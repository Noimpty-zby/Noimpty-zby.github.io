/* 解密 search.xml。
 *
 * search.xml 是全站所有文章的完整正文，一个 GET 就能下完 ——
 * 全站上锁之后它是最大的一个口子，所以构建时整体加密了
 * （见 scripts/noimpty-lockdown.js 里的第 3 节）。
 *
 * 密钥由暗号派生。派生参数必须和 Node 侧**逐字一致**，改一边就解不开：
 *   v2：PBKDF2-SHA256，随机 16 字节 salt，600000 轮，256 位
 *   v1 仅兼容读取；新构建一律使用 v2，不输出快速口令摘要。
 *   AES-256-GCM，前 12 字节是 IV，最后 16 字节是认证标签
 *
 * 对外暴露两个：
 *   loadCorpus()   解密后的文章数组。娜娜莉的全站搜索用它，站点地图也用它数篇数。
 *   loadJournal()  已连接的私有后端提供的行动日志；不读取静态日志文件。
 * 都是失败就抛，由调用方决定怎么跟主人解释。
 */
(() => {
  'use strict'

  if (window.NOIMPTY_SEARCH) return

  const LEGACY_SALT = 'noimpty-search-v1'
  const LEGACY_ITER = 120000
  const ITER = 600000

  const ROOT = () => ((window.GLOBAL_CONFIG_SITE && window.GLOBAL_CONFIG_SITE.root) || '/')

  const passphrase = () => {
    try { return (window.NOIMPTY_GATE && window.NOIMPTY_GATE.passphrase()) || '' }
    catch (_) { return '' }
  }

  const decode64 = value => {
    if (typeof value !== 'string' || !value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('SEARCH_BAD_FORMAT')
    try { return Uint8Array.from(atob(value), c => c.charCodeAt(0)) }
    catch (_) { throw new Error('SEARCH_BAD_FORMAT') }
  }
  const envelopeParameters = envelope => {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || envelope.alg !== 'AES-GCM') throw new Error('SEARCH_BAD_FORMAT')
    const enc = new TextEncoder()
    let salt, iterations, additionalData
    if (envelope.v === 2 && envelope.kdf === 'PBKDF2-SHA256' && envelope.iterations === ITER) {
      salt = decode64(envelope.salt)
      if (salt.length !== 16) throw new Error('SEARCH_BAD_FORMAT')
      iterations = ITER
      additionalData = enc.encode('noimpty-site-envelope-v2')
    } else if (envelope.v === 1 && envelope.kdf === 'PBKDF2-SHA256/120000') {
      salt = enc.encode(LEGACY_SALT); iterations = LEGACY_ITER
    } else throw new Error('SEARCH_BAD_FORMAT')
    const raw = decode64(envelope.data)
    if (raw.length < 28) throw new Error('SEARCH_BAD_FORMAT')
    return { salt, iterations, raw, additionalData }
  }
  const decrypt = async ({ salt, iterations, raw, additionalData }, pass) => {
    const enc = new TextEncoder()
    const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey'])
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt'])
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: raw.slice(0, 12), ...(additionalData ? { additionalData } : {}) }, key, raw.slice(12))
    return new TextDecoder().decode(plain)
  }

  // The search index retains rendered heading IDs. Preserve those actual IDs
  // for citations; deriving slugs from titles would break duplicate/CJK headings.
  const parseSections = html => {
    // Parse inside an inert template: index images/iframes must not trigger
    // network loads merely because the assistant builds a section index.
    const doc = new DOMParser().parseFromString('', 'text/html')
    let body = doc.body
    if (typeof doc.createElement === 'function') {
      const template = doc.createElement('template')
      template.innerHTML = html
      body = template.content
    }
    if (!body || !body.childNodes) return []
    const sections = []
    let current = { title: '', id: '', parts: [] }
    const flush = () => {
      const text = current.parts.join('').replace(/\s+/g, ' ').trim()
      if (text) sections.push({ title: current.title, id: current.id, text })
    }
    const visit = node => {
      if (node.nodeType === 3) { current.parts.push(node.textContent || ''); return }
      if (node.nodeType !== 1) return
      const tag = String(node.tagName || '').toUpperCase()
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(tag)) return
      if (/^H[1-6]$/.test(tag)) {
        flush()
        current = { title: String(node.textContent || '').replace(/\s+/g, ' ').trim(), id: node.getAttribute('id') || '', parts: [node.textContent || '', ' '] }
        return
      }
      const block = /^(P|DIV|SECTION|ARTICLE|PRE|LI|UL|OL|BLOCKQUOTE|TABLE|TR|TD|TH|BR|HR)$/.test(tag)
      if (block) current.parts.push(' ')
      for (const child of node.childNodes || []) visit(child)
      if (block) current.parts.push(' ')
    }
    for (const child of body.childNodes) visit(child)
    flush()
    return sections
  }

  const parse = xml => {
    const doc = new DOMParser().parseFromString(xml, 'text/xml')
    if (doc.querySelector?.('parsererror')) throw new Error('SEARCH_BAD_FORMAT')
    return [...doc.querySelectorAll('entry')].map(e => {
      const content = (e.querySelector('content') || {}).textContent || ''
      const sections = parseSections(content)
      return {
        title: (e.querySelector('title') || {}).textContent || '',
        url: (e.querySelector('url') || {}).textContent || '',
        text: sections.length ? sections.map(s => s.text).join(' ') : content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
        sections
      }
    }).filter(p => p.title)
  }

  const INDEX_PATH = () => `${ROOT()}search.xml`.replace(/\/{2,}/g, '/')

  /** 这个地址是不是那份索引。给下面接管主题搜索用。 */
  const isIndexUrl = url => {
    try {
      const target = new URL(String(url || ''), window.location.origin)
      return target.origin === window.location.origin && target.pathname === INDEX_PATH()
    }
    catch (_) { return false }
  }

  /* 原生 fetch 必须在打补丁之前抓住。
   * 下面会把 window.fetch 换掉，而解密自己也要 fetch 那个文件 ——
   * 用换过的那个就是无限递归。 */
  const nativeFetch = window.fetch.bind(window)

  // 共享请求有自己的期限；任何一个调用者取消，都不应影响其他正在等索引的人。
  // 期限覆盖响应正文读取，防止只收到 headers 后连接悬挂，pending 永久不能重试。
  const fetchResource = async (url, cache) => {
    const controller = new AbortController()
    let timer
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('SEARCH_TIMEOUT')
        controller.abort(error)
        reject(error)
      }, 20000)
    })
    try {
      return await Promise.race([(async () => {
        const res = await nativeFetch(url, { signal: controller.signal, ...(cache ? { cache } : {}) })
        return { ok: res.ok, status: res.status, body: await res.text() }
      })(), deadline])
    } finally { clearTimeout(timer) }
  }


  const decryptPayload = async envelope => {
    const parameters = envelopeParameters(envelope)
    const pass = passphrase()
    if (!pass) throw new Error('SEARCH_LOCKED')
    try { return await decrypt(parameters, pass) }
    catch (_) { throw new Error('SEARCH_BAD_KEY') }
  }

  let generation = 0
  let xml = null
  let xmlPending = null

  /** 解密后的 search.xml 原文。主题的搜索要的是这个，loadCorpus 也从它来。 */
  const loadXml = async () => {
    if (xml != null) return xml
    if (xmlPending) return xmlPending

    const revision = generation
    const pending = (async () => {
      const res = await fetchResource(INDEX_PATH())
      if (!res.ok) throw new Error(`SEARCH_HTTP_${res.status}`)
      const body = res.body.trim()

      // 没配 NOIMPTY_PASSPHRASE 构建出来的是空壳，也可能是还没加密的旧产物
      if (body.startsWith('<')) {
        if (!parse(body).length) throw new Error('SEARCH_EMPTY')
        return body
      }

      let envelope
      try { envelope = JSON.parse(body) } catch (_) { throw new Error('SEARCH_BAD_FORMAT') }
      const plain = await decryptPayload(envelope)
      parse(plain)
      return plain
    })().then(body => {
      if (revision !== generation) throw new Error('SEARCH_RESET')
      return (xml = body)
    })
    xmlPending = pending
    try { return await pending } finally { if (xmlPending === pending) xmlPending = null }
  }

  let cache = null
  const loadCorpus = async () => {
    if (cache) return cache
    const revision = generation
    const body = await loadXml()
    if (revision !== generation) throw new Error('SEARCH_RESET')
    return (cache = parse(body))
  }

  /* ---------------- 接管主题自带的那个搜索 ----------------
   *
   * 导航栏那个放大镜到今天为止是**死的**：theme 的 local-search.js 直接
   *   DOMParser().parseFromString(res, 'text/xml').querySelectorAll('entry')
   * 而全站上锁之后 /search.xml 已经是密文信封（{"v":1,"alg":"AES-GCM",…}）。
   * 拿 JSON 当 XML 解析得到的是 parsererror 文档，entry 数为 0 —— 于是
   * this.datas = []，搜什么都是「没有找到」。整条路径不抛异常，
   * 所以控制台干净、catch 不到，没有任何人会发现。
   * 娜娜莉的 @@ACT{"do":"search"} 驱动的也是同一个框，同样搜不出东西。
   *
   * 修法是把它那一次 fetch 接管过来，还给它解密后的 XML。
   * 为什么不去改 local-search.js：那是主题文件，重装依赖就被覆盖
   * （README 第一节就写着别动 node_modules/hexo-theme-butterfly）。
   *
   * 只认那一个地址，别的一律原样放行 —— 娜娜莉调 DeepSeek/Tavily、
   * 日程页调 GitHub API 走的都是同一个 fetch。 */
  if (!window.__NOIMPTY_SEARCH_PATCHED__) {
    window.__NOIMPTY_SEARCH_PATCHED__ = true
    const EMPTY = '<?xml version="1.0" encoding="utf-8"?>\n<search></search>\n'
    const asXml = text => new Response(text, {
      status: 200, headers: { 'Content-Type': 'application/xml' }
    })
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && (input.url || input.href)) || ''
      const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase()
      if (method !== 'GET' || !isIndexUrl(url)) return nativeFetch(input, init)
      const signal = (init && init.signal) || (input && input.signal)
      if (signal && signal.aborted) return Promise.reject(signal.reason || new DOMException('Aborted', 'AbortError'))
      // 解不开（还没解锁、暗号不对、构建时没给暗号）就给一份合法但空的 XML。
      // 比把密文塞给它强：至少 DOMParser 不会产出 parsererror。
      const response = loadXml().then(asXml, () => asXml(EMPTY))
      if (!signal) return response
      // Cancelling one caller must not cancel the shared index load for other readers.
      return new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason || new DOMException('Aborted', 'AbortError'))
        signal.addEventListener('abort', abort, { once: true })
        response.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
      })
    }
  }

  // The theme permanently caches even a failed fetch as an empty index. Check
  // the shared loader first so a temporary failure leaves a same-page retry.
  // Wrap the installed class at load time; never edit files in node_modules.
  const installThemeRetry = () => {
    if (typeof LocalSearch !== 'function' || typeof LocalSearch.prototype.fetchData !== 'function') return false
    const fetchData = LocalSearch.prototype.fetchData
    const pending = new WeakMap()
    LocalSearch.prototype.fetchData = function (...args) {
      if (!isIndexUrl(this.path)) return fetchData.apply(this, args)
      if (this.isfetched) return
      if (pending.has(this)) return pending.get(this)
      const request = loadXml().then(() => fetchData.apply(this, args)).catch(error => {
        const loading = document.getElementById('loading-database')
        if (!loading) return
        const message = document.createElement('span')
        message.textContent = window.NOIMPTY_SEARCH.explain(String(error && error.message || error)) + ' '
        const retry = document.createElement('button')
        retry.type = 'button'
        retry.textContent = '重试'
        retry.addEventListener('click', () => {
          retry.disabled = true
          retry.textContent = '重试中…'
          this.fetchData()
        })
        loading.replaceChildren(message, retry)
      }).finally(() => pending.delete(this))
      pending.set(this, request)
      return request
    }
    return true
  }
  if (!installThemeRetry()) window.addEventListener?.('load', installThemeRetry, { once: true })

  // Journal data belongs to the authenticated backend, not to the static index.
  // Bind lazily: this head script loads before NANALY_AGENT in the page footer.
  let journal = null, journalAt = 0, journalPending = null, journalGeneration = 0
  let journalAgent = null, journalUnsubscribe = null, journalController = null
  const clearJournal = () => {
    journalGeneration++; journal = null; journalAt = 0; journalPending = null
    journalController?.abort(new Error('SEARCH_RESET')); journalController = null
  }
  const watchJournalAgent = () => {
    const agent = window.NANALY_AGENT
    if (agent !== journalAgent) {
      journalUnsubscribe?.(); clearJournal(); journalAgent = agent
      journalUnsubscribe = agent?.subscribe?.(state => {
        if (!state.connected || state.revision === null || state.connection !== 'connected') clearJournal()
      }) || null
    }
    return agent
  }
  const journalAllowed = agent => !window.NANALY_BACKUP_PENDING && window.NOIMPTY_GATE?.unlocked() === true &&
    agent === window.NANALY_AGENT && agent?.configured?.() === true
  const loadJournal = async () => {
    const agent = watchJournalAgent()
    if (!journalAllowed(agent)) {
      clearJournal()
      throw new Error(window.NOIMPTY_GATE?.unlocked() === true ? 'JOURNAL_UNAVAILABLE' : 'SEARCH_LOCKED')
    }
    if (typeof agent.privateContent !== 'function') throw new Error('JOURNAL_UNAVAILABLE')
    if (journal && Date.now() >= journalAt && Date.now() - journalAt < 60000) return journal
    if (journalPending) return journalPending
    const revision = journalGeneration
    const controller = new AbortController()
    journalController = controller
    let timer, onAbort
    const deadline = new Promise((_, reject) => {
      onAbort = () => reject(controller.signal.reason || new Error('SEARCH_RESET'))
      controller.signal.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => controller.abort(new Error('SEARCH_TIMEOUT')), 20000)
    })
    const pending = Promise.race([Promise.resolve().then(() => agent.privateContent('journal', { signal: controller.signal })), deadline]).then(value => {
      if (revision !== journalGeneration || agent !== window.NANALY_AGENT) throw new Error('SEARCH_RESET')
      if (!journalAllowed(agent)) { clearJournal(); throw new Error('SEARCH_LOCKED') }
      const decoded = value?.data
      const entries = Array.isArray(decoded) ? decoded : decoded?.entries
      if (!Array.isArray(entries)) throw new Error('SEARCH_BAD_FORMAT')
      journalAt = Date.now()
      return (journal = entries.filter(e => e && typeof e === 'object'
        && typeof e.at === 'string' && typeof e.who === 'string' && typeof e.what === 'string'))
    }).finally(() => {
      clearTimeout(timer); controller.signal.removeEventListener('abort', onAbort)
      if (journalController === controller) journalController = null
      if (journalPending === pending) journalPending = null
    })
    journalPending = pending
    return pending
  }

  const MESSAGES = {
    JOURNAL_UNAVAILABLE: '请先在娜娜莉工作室连接私有后端，再读取行动日志。',
    SEARCH_LOCKED: '还没解锁 —— 站内搜索要用暗号解密索引，先在任意一个板块页输一次暗号。',
    SEARCH_BAD_KEY: '索引解不开。多半是暗号改过、但站点还没重新构建（改暗号后必须重新部署一次）。',
    SEARCH_EMPTY: '索引是空的。构建时没有提供 NOIMPTY_PASSPHRASE，所以 search.xml 被清空了。',
    SEARCH_TIMEOUT: '读取站内索引超时，请检查网络后重试。',
    SEARCH_RESET: '站内索引已刷新，请重试。',
    SEARCH_BAD_FORMAT: '索引格式不对，可能是构建产物坏了 —— 重新部署一次试试。'
  }

  window.NOIMPTY_SEARCH = Object.freeze({
    loadCorpus,
    loadJournal,
    decryptPayload,
    isIndexUrl,
    explain: code => MESSAGES[code] || '站内索引读不出来。',
    reset: () => {
      generation++; cache = null; xml = null; xmlPending = null; clearJournal()
      window.dispatchEvent?.(new Event('noimpty:search-reset'))
    }
  })
})()
