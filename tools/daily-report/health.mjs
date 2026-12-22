// 健康与泄漏检查。
//
// 这个站是 GitHub Pages 上的纯静态站：没有服务器、没有数据库、没有后台登录。
// 「被入侵」这类威胁在这里不成立，真正的风险是「不小心漏出去」和「悄悄坏掉」。
// 所以这里查的是：受保护文章有没有漏进公开索引、站点还活着吗、构建有没有红、
// 证书还有多久到期、有没有死链和挂掉的图。

import tls from 'node:tls'
import { CFG, WINDOW } from './sources.mjs'
import { probeUrl, canaryOk, looksThrottled, mapLimit, sitePages } from '../nanaly/probe.mjs'

const T = (ms = 15000) => AbortSignal.timeout(ms)
const text = async (url, ms) => {
  const res = await fetch(url, { signal: T(ms), redirect: 'follow' })
  return { status: res.status, ok: res.ok, body: res.ok ? await res.text() : '' }
}

/* 只取正文开头的一小截，读够就把连接掐掉。
 *
 * 这是给 search.xml 用的：它是全站正文的密文，2 MB 上下，
 * 而判断「它到底是不是密文」只需要开头那几百字节。更要命的是它排在
 * crawlSite() 那一百多个请求后面 —— 整包拉完很容易撞上 GitHub Pages
 * 那边的限流，连接被掐，undici 抛出来的是一句没头没脑的
 * `TypeError: terminated`，于是整栏上锁检查显示成「检查失败」。
 *
 * 先用 Range 跟服务器要前几 KB；它要是不认（返回 200 而不是 206），
 * 就自己从流里读够了主动 cancel。两种情况都不会把整包下下来。
 * total 从 Content-Range / Content-Length 拿，用来在报告里写体积。
 */
const head = async (url, bytes = 2048, ms = 15000) => {
  const res = await fetch(url, {
    signal: T(ms),
    redirect: 'follow',
    headers: { Range: `bytes=0-${bytes - 1}` }
  })
  const cr = res.headers.get('content-range') || ''
  const total = Number((cr.match(/\/(\d+)\s*$/) || [])[1] || res.headers.get('content-length') || 0)
  if (!res.ok || !res.body) {
    try { await res.body?.cancel() } catch (_) { /* 已经没了就算了 */ }
    return { status: res.status, ok: res.ok, body: '', total }
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let body = ''
  try {
    while (body.length < bytes) {
      const { done, value } = await reader.read()
      if (done) break
      body += dec.decode(value, { stream: true })
    }
  } finally {
    try { await reader.cancel() } catch (_) { /* 同上 */ }
  }
  return { status: res.status, ok: true, body, total }
}

const LEVEL = { ok: 'ok', warn: 'warn', bad: 'bad' }

// ---------------- 1. 上锁有没有漏 ----------------

/* 这一项跟着「全站上锁」重写过一次，因为原来那个问法已经不成立了。
 *
 * 以前的问法是「受保护的那几篇，有没有漏进公开的索引页」——
 * 那时候大部分内容是公开的，protected 是少数派。
 *
 * 现在反过来了：**除了首页和关于页，全站都在锁后面。**
 * 拿旧问法去查，它会把 /archives/ 里有文章链接报成泄漏 ——
 * 可是 /archives/ 自己也在锁后面，那不是泄漏。上一版日报天天报 5 处泄漏，
 * 全是这么来的：检查本身过时了，不是站点真的漏了。
 *
 * 新的问法是四条，每一条对应一个「不用打开任何上锁页面就能拿到内容」的口子：
 *
 *   1. 真正公开的那几个页面（现在只有首页）上，有没有出现**文章**的链接
 *   2. atom.xml / sitemap.xml 还在不在（它们应该已经被 lockdown 移除）
 *   3. search.xml 有没有加密（它是全站正文，一个 GET 就下完）
 *   4. robots.txt 有没有拒绝爬虫
 *
 * 这四条都干净，才叫「软锁做到位了」。
 * 至于「打开上锁页面看源代码」——那是软锁的固有边界，不在这里查，
 * 见 scripts/noimpty-lockdown.js 顶部的说明。
 */
export const checkLeak = async (crawl) => {
  const out = { name: '上锁检查', level: LEVEL.ok, detail: '', items: [] }

  /* 单条子检查出错时只降到 warn，而且**不许覆盖已经查实的 bad**。
   *
   * 原来四条子检查共用一个 try，catch 里无条件 `out.level = warn`。
   * 于是 2026-08-26 那份日报长这样：① 已经判定有泄漏（bad），接着拉
   * search.xml 时抛了 terminated，最后整栏显示成「留意 · 检查失败：terminated」——
   * 一次网络抖动就能把真漏洞盖成一行「检查失败」。这是这一项里最不能接受的坏法：
   * 它恰好在「确实漏了」的时候最容易把话说轻。 */
  const degrade = (where, e) => {
    out.items.push({ where, note: '这一项没查成：' + String((e && e.message) || e).slice(0, 80), leak: false })
    if (out.level === LEVEL.ok) out.level = LEVEL.warn
    return 1
  }

  // 锁清单是后面每一条的前提，取不到就只能整项作废
  let manifest
  try {
    const man = await text(`${CFG.site}/js/protected-manifest.js`)
    if (!man.ok) {
      out.level = LEVEL.warn
      out.detail = `取不到 protected-manifest.js（HTTP ${man.status}）—— 锁清单没生成，全站可能都是公开的`
      return out
    }
    const m = man.body.match(/Object\.freeze\((\{[\s\S]*\})\)/)
    manifest = m ? JSON.parse(m[1]) : {}
  } catch (e) {
    out.level = LEVEL.warn
    out.detail = '取不到锁清单：' + String((e && e.message) || e).slice(0, 120)
    return out
  }

  const locked = (manifest.entries || []).map(e => e.path)
  const publicPaths = new Set(['/', ...(manifest.publicPaths || [])])
  const postPaths = locked.filter(p => /^\/\d{4}\//.test(p))

  if (!locked.length) {
    out.level = LEVEL.bad
    out.detail = '锁清单是空的 —— 全站都是公开的'
    return out
  }

  let bad = 0
  let failed = 0

  /* ① 公开页面上不该出现**文章**链接。
   *
   * 只比 postPaths，不要比 locked ——「链到一个上锁页面」不是泄漏。
   * 首页的导航栏永远挂着 /archives/、/categories/、/tags/，板块卡片还链着
   * /extra/、/in-class/、/life/，这些页面自己全都在锁后面，点过去只会弹暗号框，
   * 拿不到任何东西。tools/checks/leakcheck.mjs 里那份「这些不算泄漏」的清单
   * （归档 / 分类 / 标签）说的是同一件事，两边口径必须一致。
   *
   * 这里曾经写的是 locked.filter(...)。postPaths 就在上面几行算好了，
   * 却只被末尾那句成功文案用到 —— 检查本身从来没用过它。
   * 后果是从 2026-08-19 起，日报每天都报「发现 1 处漏洞 · 公开页 / 挂着 3 个
   * 内部链接」，命中的全是导航链接，文章一篇都没有。天天喊狼来了，
   * 真漏的那天就没人看了。
   *
   * 至于公开页上会不会写出「屋里放着什么」（课程名、技术栈这类人话），
   * 那是另一回事，由 tools/checks/leakcheck.mjs 在构建时按敏感词查，
   * pages.yml 里红了就不部署。别把那件事挪到这里来做。 */
  // 抓取失败的页面不会出现在 html 中。逐个核对应该公开的页面才能发现漏查。
  for (const where of publicPaths) {
    const body = crawl?.html.get(CFG.site + where)
    if (!body?.trim()) {
      failed += degrade(`公开页 ${where}`, new Error('未取得页面内容'))
      continue
    }
    const hit = postPaths.filter(p => body.includes(`href="${p}"`) || body.includes(`href='${p}'`))
    if (hit.length) {
      out.items.push({ where: `公开页 ${where}`, note: `挂着 ${hit.length} 篇文章的链接：${hit.slice(0, 3).join('、')}`, leak: true })
      out.level = LEVEL.bad
      bad++
    }
  }

  // ② feed 和 sitemap 应该已经不存在
  for (const [label, path] of [['RSS/Atom', '/atom.xml'], ['站点地图', '/sitemap.xml']]) {
    try {
      const r = await text(`${CFG.site}${path}`, 15000)
      if (r.ok) {
        out.items.push({ where: label, note: `${path} 还能访问 —— 它会把文章清单直接推出去，应该关掉`, leak: true })
        out.level = LEVEL.bad
        bad++
      } else if (r.status === 404 || r.status === 410) {
        out.items.push({ where: label, note: `已关闭（HTTP ${r.status}）`, leak: false })
      } else {
        failed += degrade(label, new Error(`HTTP ${r.status}，无法确认已关闭`))
      }
    } catch (e) { failed += degrade(label, e) }
  }

  // ③ search.xml 必须是密文。它是这套软锁里唯一一个「一个 URL 拿走全站正文」的口子。
  //    只取开头 2KB —— 判密文用得着的就是开头那几百字节，见 head() 上面的说明。
  try {
    const s = await head(`${CFG.site}/search.xml`, 2048, 20000)
    // 只读了开头，体积得靠响应头拿；拿不到就别硬凑一个说法
    const size = s.total ? `${(s.total / 1024).toFixed(0)} KB` : ''
    if (!s.ok) {
      failed += degrade('搜索索引', new Error(`HTTP ${s.status}`))
    } else if (s.body.trim().startsWith('{') && /"alg"\s*:\s*"AES-GCM"/.test(s.body.slice(0, 400))) {
      out.items.push({ where: '搜索索引', note: size ? `已加密（${size} 密文）` : '已加密（密文，取不到大小）', leak: false })
    } else if (/<entry>/.test(s.body)) {
      out.items.push({ where: '搜索索引', note: `search.xml 是明文${size ? `，${size}` : ''} —— 全站正文一个 GET 就下完，构建时没有 NOIMPTY_PASSPHRASE`, leak: true })
      out.level = LEVEL.bad
      bad++
    } else if (/<search\s*>\s*<\/search>/.test(s.body)) {
      out.items.push({ where: '搜索索引', note: '是空的（没配暗号，站内搜索用不了，但也没漏）', leak: false })
    } else {
      failed += degrade('搜索索引', new Error('返回格式不明，不能当作空索引'))
    }
  } catch (e) { failed += degrade('搜索索引', e) }

  // ④ robots.txt
  try {
    const rb = await text(`${CFG.site}/robots.txt`, 15000)
    if (!rb.ok) {
      failed += degrade('爬虫', new Error(`robots.txt 返回 HTTP ${rb.status}`))
    } else if (!/^Disallow:[ \t]*\/[ \t]*\r?$/m.test(rb.body)) {
      out.items.push({ where: '爬虫', note: 'robots.txt 没有拒绝全站抓取，页面可能被搜索引擎收录', leak: true })
      if (out.level === LEVEL.ok) out.level = LEVEL.warn
    } else {
      out.items.push({ where: '爬虫', note: 'robots.txt 已拒绝全站抓取', leak: false })
    }
  } catch (e) { failed += degrade('爬虫', e) }

  const summary = [`${locked.length} 个路径上锁（含 ${postPaths.length} 篇文章）`]
  if (bad) summary.push(`发现 ${bad} 处漏洞`)
  if (failed) summary.push(`${failed} 项没查成`)
  if (out.items.some(i => i.where === '爬虫' && i.leak)) summary.push('robots.txt 没有拒绝全站抓取')
  if (out.level === LEVEL.ok) summary.push('公开面干净')
  out.detail = summary.join('，')
  return out
}

// ---------------- 2. 站点可用性 + 证书 ----------------

export const checkSite = async () => {
  const out = { name: '站点可用性', level: LEVEL.ok, detail: '', items: [] }
  try {
    const t0 = Date.now()
    const res = await fetch(`${CFG.site}/`, { signal: T(20000) })
    const ms = Date.now() - t0
    if (!res.ok) { out.level = LEVEL.bad; out.detail = `首页返回 HTTP ${res.status}`; return out }
    out.items.push({ where: '首页', note: `HTTP ${res.status}，${ms}ms` })

    const host = new URL(CFG.site).hostname
    const days = await new Promise(resolve => {
      const s = tls.connect({ host, port: 443, servername: host }, () => {
        const c = s.getPeerCertificate()
        s.end()
        resolve(c && c.valid_to ? Math.round((Date.parse(c.valid_to) - Date.now()) / 86400000) : null)
      })
      s.setTimeout(12000, () => { s.destroy(); resolve(null) })
      s.on('error', () => resolve(null))
    })
    if (days == null) out.items.push({ where: '证书', note: '读不到（不影响访问）' })
    else {
      out.items.push({ where: '证书', note: `还有 ${days} 天到期` })
      if (days < 14) { out.level = LEVEL.bad; out.detail = `证书只剩 ${days} 天` }
      else if (days < 30) { out.level = LEVEL.warn; out.detail = `证书剩 ${days} 天` }
    }
    if (!out.detail) out.detail = `正常，首页 ${ms}ms`
  } catch (e) {
    out.level = LEVEL.bad
    out.detail = '连不上：' + String(e.message || e).slice(0, 160)
  }
  return out
}

// ---------------- 3. 构建状态 ----------------

export const checkBuild = async () => {
  const out = { name: '自动部署', level: LEVEL.ok, detail: '', items: [] }
  if (!CFG.ghToken) { out.detail = '没有 GITHUB_TOKEN，这项跳过'; return out }
  try {
    const res = await fetch(
      `https://api.github.com/repos/${CFG.repo}/actions/workflows/pages.yml/runs?per_page=5`,
      { headers: { Authorization: `Bearer ${CFG.ghToken}`, accept: 'application/vnd.github+json' }, signal: T(20000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const runs = (await res.json()).workflow_runs
    if (!Array.isArray(runs)) throw new Error('GitHub 没有返回构建记录列表')
    if (!runs.length) { out.level = LEVEL.warn; out.detail = '最近没有构建记录，无法确认部署状态'; return out }
    const last = runs[0]
    const isFailure = r => ['failure', 'timed_out', 'action_required', 'startup_failure'].includes(r.conclusion)
    const isSuccess = r => r.status === 'completed' && r.conclusion === 'success'
    const failed = runs.filter(isFailure).length
    const successful = runs.filter(isSuccess).length
    out.items.push({ where: '最近一次', note: `${last.display_title?.slice(0, 40) || last.head_branch || 'Pages'} → ${last.conclusion || last.status || '状态未知'}` })
    if (isFailure(last)) {
      out.level = LEVEL.bad
      // 私密后端检查和静态发布独立进行，单凭工作流结论无法断定线上版本。
      out.detail = '最近一次 Pages 工作流失败，请查看失败的任务和实际部署结果'
    } else if (!isSuccess(last)) {
      out.level = LEVEL.warn
      out.detail = `最近一次部署尚未成功（${last.conclusion || last.status || '状态未知'}）`
    } else if (successful < runs.length) {
      out.level = LEVEL.warn
      out.detail = `最近 ${runs.length} 次运行中，${successful} 次成功，${failed} 次失败，${runs.length - successful - failed} 次为其他状态`
    } else out.detail = `最近 ${runs.length} 次构建全部成功`
  } catch (e) {
    out.level = LEVEL.warn
    out.detail = '查不到：' + String(e.message || e).slice(0, 120)
  }
  return out
}

// ---------------- 4. 依赖漏洞 ----------------

export const checkDeps = async () => {
  const out = { name: '依赖漏洞', level: LEVEL.ok, detail: '', items: [] }
  if (!CFG.ghToken) { out.level = LEVEL.warn; out.detail = '没有 GITHUB_TOKEN'; return out }
  try {
    const res = await fetch(
      `https://api.github.com/repos/${CFG.repo}/dependabot/alerts?state=open&per_page=100`,
      { headers: { Authorization: `Bearer ${CFG.ghToken}`, accept: 'application/vnd.github+json' }, signal: T(20000) })
    if (res.status === 403 || res.status === 404) {
      // 这个工作流按最小权限配置，本来就读不到 Dependabot —— 这是预期，不是问题。
      // 以前报 warn，结果每天的邮件标题都挂着「⚠️ 有问题要处理」，
      // 「没事就不发」的开关也永远失效。天天喊狼来了的告警等于没有告警。
      out.detail = '这项已跳过（工作流的 token 按最小权限配置，读不到 Dependabot）'
      return out
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const alerts = await res.json()
    const by = s => alerts.filter(a => a.security_advisory?.severity === s).length
    const crit = by('critical'), high = by('high')
    // 新出现的才值得打扰你，老的在 GitHub 页面上一直挂着
    const fresh = alerts.filter(a => Date.parse(a.created_at) >= WINDOW.start)
    fresh.slice(0, 5).forEach(a => out.items.push({
      where: a.dependency?.package?.name || '?',
      note: `${a.security_advisory?.severity} — ${(a.security_advisory?.summary || '').slice(0, 70)}`
    }))
    if (fresh.length) {
      out.level = crit ? LEVEL.bad : LEVEL.warn
      out.detail = `新增 ${fresh.length} 条（累计 ${alerts.length} 条：${crit} 严重 / ${high} 高危）`
    } else {
      out.detail = alerts.length
        ? `没有新增。累计 ${alerts.length} 条（${crit} 严重 / ${high} 高危），都是构建期依赖，不进最终网页`
        : '没有未处理的告警'
    }
  } catch (e) {
    out.level = LEVEL.warn
    out.detail = '查不到：' + String(e.message || e).slice(0, 120)
  }
  return out
}

// ---------------- 抓一遍全站（泄漏检查和死链检查共用） ----------------

/* 把站内的 HTML 页面抓下来，同时收集所有站内地址。
 *
 * 种子来自锁清单而不是 sitemap（全站上锁之后 sitemap 已经不存在，
 * 详见 probe.mjs 里 sitePages 上面那段）。锁清单里已经包含了分类页、
 * 标签页和按年月归档，比原来的 sitemap 全得多。
 *
 * 仍然要顺着 <a> 再走一层：分页页（/page/2/）是模板生成的，
 * 不在 locals.pages 里，因此也不在锁清单里 ——
 * 而受保护文章的标题恰恰最容易漏在那种地方。
 */
export const crawlSite = async () => {
  const seeds = await sitePages(CFG.site)
  if (!seeds) return null

  const html = new Map()          // url -> 页面源码
  const targets = new Set()       // 所有站内地址（含图片等静态资源）
  const isPage = u => !/\.(png|jpe?g|gif|webp|svg|ico|css|js|xml|json|txt|woff2?|ttf|mp3|mp4|pdf|zip)$/i.test(u)

  const visit = async url => {
    if (html.has(url)) return []
    const r = await text(url, 20000).catch(() => ({ ok: false }))
    if (!r.ok) { targets.add(url); return [] }
    html.set(url, r.body)
    const grab = re => [...r.body.matchAll(re)].map(m => m[1])
    const found = []
    ;[...grab(/<a[^>]+href="([^"#?]+)"/g), ...grab(/<img[^>]+src="([^"?]+)"/g)].forEach(h => {
      if (/^(mailto:|javascript:|data:|#)/.test(h)) return
      let abs
      try { abs = new URL(h, url).href } catch (_) { return }
      if (new URL(abs).origin !== new URL(CFG.site).origin) return
      abs = abs.split('#')[0]
      targets.add(abs)
      if (isPage(abs)) found.push(abs)
    })
    return found
  }

  // 第一层：锁清单上的页面
  const first = await mapLimit(seeds.slice(0, 60), 3, visit)
  // 第二层：第一层链出去的站内页面（分页、标签、分类都在这一层）
  const more = [...new Set(first.flat())].filter(u => !html.has(u)).slice(0, 60)
  await mapLimit(more, 3, visit)

  return { html, targets, pageCount: html.size }
}

// ---------------- 5. 死链与挂掉的图 ----------------

export const checkLinks = async (crawl) => {
  const out = { name: '死链与坏图', level: LEVEL.ok, detail: '', items: [] }
  try {
    if (!crawl) { out.level = LEVEL.warn; out.detail = '取不到锁清单，没法扫'; return out }
    const list = [...crawl.targets].slice(0, 400)
    const broken = []
    // 并发压到 3。并发本身就是限流的来源 —— 扫得快一点换来一堆误报，不划算。
    await mapLimit(list, 3, async u => {
      const bad = await probeUrl(u, true)
      if (bad) broken.push({ url: u, status: bad.verdict === 'unreachable' ? '连不上' : bad.status })
    })

    // 坏得太多多半是被限流了，不是站真的塌了。宁可这次不报。
    if (looksThrottled(broken.length, list.length)) {
      out.level = LEVEL.warn
      out.detail = `${list.length} 个地址里有 ${broken.length} 个失败，可能限流或站点故障，暂时无法确认`
      return out
    }

    broken.slice(0, 12).forEach(b => out.items.push({
      where: b.url.replace(CFG.site, '') || '/', note: String(b.status)
    }))
    if (broken.length) {
      out.level = LEVEL.bad
      out.detail = `${list.length} 个地址里有 ${broken.length} 个打不开（每个都复核过三次）`
    } else {
      out.detail = `扫了 ${crawl.pageCount} 个页面、${list.length} 个地址，全部正常`
    }
  } catch (e) {
    out.level = LEVEL.warn
    out.detail = '检查失败：' + String(e.message || e).slice(0, 160)
  }
  return out
}

// ---------------- 6. 娜娜莉还叫得动吗 ----------------

/* 前面五项开工时就能查完，这一项必须等她把今天要说的话都说完 ——
 * 它数的不是「接口现在通不通」，而是「今晚这几次真实调用有没有挂」。
 *
 * 专门探一针当然更简单，但探针通过、真正那一次挂掉的报告照样是全绿的：
 * 2026-09-14 丢掉的那篇读后反馈正是这种挂法 —— 模型活得好好的，
 * 十一个小时后还给同一篇文章写了批注，就是日报那一次没答上来。
 * 而当时整封邮件唯一的痕迹，是读后反馈那一格里的一句降级文案。
 *
 * 所以这一项由 run.mjs 在所有 ask() 之后追加，见那边的调用点。
 */
export const checkModel = (state, tokens = '') => {
  const out = { name: '娜娜莉的模型', level: LEVEL.ok, detail: '', items: [] }
  // 花了多少 token 挂在这一行后面：命中率低的时候，这是唯一看得见的地方
  const cost = tokens ? ' · ' + tokens : ''
  if (state.keyless) {
    out.level = LEVEL.warn
    out.detail = '没有配置 DEEPSEEK_API_KEY —— 这封邮件里她说的每一句都是模板文字'
    return out
  }
  if (!state.calls) { out.detail = '今天没有需要她开口的地方'; return out }
  if (!state.fails) { out.detail = `${state.calls} 次调用全部成功` + cost; return out }
  // 挂一次就报 bad 会变成天天喊狼来了（见上面 Dependabot 那一段）：
  // 重试之后仍然失败的单次调用只是少了一格内容，站点本身没事。
  // 几次调用全挂才是真的哑了 —— 那种情况下整封邮件的「人话」都是模板。
  out.level = state.calls > 1 && state.fails >= state.calls ? LEVEL.bad : LEVEL.warn
  out.detail = `${state.calls} 次调用挂了 ${state.fails} 次（重试之后仍然失败）` + cost
  out.items.push({ where: '最后一次失败', note: state.why || '未知原因' })
  return out
}

// 一张表里最难看的那一项决定整体颜色。
// runHealth 和「跑完之后才追加进来的检查」共用这一份，别再各写一套。
export const worstOf = checks => checks.some(c => c.level === LEVEL.bad) ? 'bad'
  : checks.some(c => c.level === LEVEL.warn) ? 'warn' : 'ok'

export const runHealth = async () => {
  // 顺序是有讲究的，别改回并行。
  //
  // 抓全站那几十上百个请求会把同时进行的首页探测一起挤进限流，
  // 于是「站点可用性」被判成挂了，邮件标题挂上「⚠️ 有问题要处理」——
  // 一个纯粹由检查自己制造出来的故障。
  const site = await checkSite()
  const [build, deps] = await Promise.all([checkBuild(), checkDeps()])

  // 哨兵：这台 runner 现在真的能访问站点吗？不能就整轮不判，别误报。
  let crawl = null
  if (await canaryOk(CFG.site)) crawl = await crawlSite()

  const leak = await checkLeak(crawl)
  const links = crawl
    ? await checkLinks(crawl)
    : { name: '死链与坏图', level: LEVEL.warn, detail: '这次连首页都取不到，检查未完成，无法区分网络问题和站点故障', items: [] }

  const checks = [leak, site, build, deps, links]
  return { checks, worst: worstOf(checks) }
}
