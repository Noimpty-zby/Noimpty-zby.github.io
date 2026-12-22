import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { privateFixture } from '../private-fixture.mjs'

process.env.GITHUB_TOKEN = 'offline-fixture'
process.env.NANALY_GITHUB_TOKEN = 'offline-fixture'
process.env.SITE_URL = 'https://example.invalid'
const { patrol, react } = await import('../../nanaly/patrol.mjs')
const { commitJournal } = await import('../../nanaly/journal.mjs')
const connection = nodes => ({ nodes, pageInfo: { hasNextPage: false, hasPreviousPage: false } })
const discussion = id => ({ id, title: `2026/09/20/${id}/`, comments: connection([]), reactions: connection([]) })

const withFetch = async (impl, fn) => {
  const previous = globalThis.fetch
  globalThis.fetch = impl
  try { return await fn() } finally { globalThis.fetch = previous }
}
const siteFetch = ({ issue = false, manifest = true } = {}) => async (url, init) => {
  if (url === 'https://example.invalid/') return new Response(null, { status: 200 })
  if (url.endsWith('/js/protected-manifest.js')) return manifest
    ? new Response('window.NOIMPTY_PRIVACY = Object.freeze(' + JSON.stringify({ entries: [{ path: '/2026/09/20/test/' }] }) + ');')
    : new Response('unavailable', { status: 503 })
  if (url === 'https://example.invalid/2026/09/20/test/') return new Response(`<div id="article-container">${issue ? '<span class="katex-error">bad formula</span>' : '<p>Article</p>'}</div>`)
  assert.equal(url, 'https://api.github.com/graphql')
  assert.doesNotMatch(JSON.parse(init.body).query, /mutation/)
  return Response.json({ message: 'Unavailable' }, { status: 503 })
}

await test('a missing site manifest is an incomplete patrol, not a successful empty scan', async () => {
  await withFetch(siteFetch({ manifest: false }), () => assert.rejects(patrol(), /锁清单.*未完成/))
})

await test('patrol issues cannot silently disappear when discussion lookup fails', async () => {
  await withFetch(siteFetch({ issue: true }), () => assert.rejects(patrol(), /无法读取讨论/))
})

await test('a completed healthy patrol records its result without requiring GitHub or a model', async () => {
  const fixture = await privateFixture()
  try {
    let githubCalls = 0
    const serve = siteFetch()
    const result = await withFetch(async (url, init) => {
      if (url === 'https://api.github.com/graphql') githubCalls++
      return serve(url, init)
    }, patrol)
    assert.equal(result.checked, 1)
    assert.equal(result.reported, 0)
    assert.equal(result.failed, 0)
    assert.equal(githubCalls, 0)
    await commitJournal()
    assert.match(fixture.read('journal').data.entries[0].what, /未发现本次检查范围内的问题/)
  } finally { fixture.close() }
})

await test('reaction lookup failures remain observable to the job entrypoint', async () => {
  await withFetch(async () => Response.json({ message: 'Unavailable' }, { status: 503 }),
    () => assert.rejects(react(), /HTTP 503/))
})

await test('one failed reaction does not prevent the next target, but still fails the run after recording successes', async () => {
  const fixture = await privateFixture()
  const mutated = []
  try {
    await withFetch(async (_url, init) => {
      const { query, variables } = JSON.parse(init.body)
      if (!/mutation/.test(query)) return Response.json({ data: { repository: { discussions: connection([discussion('bad'), discussion('good')]) } } })
      mutated.push(variables.s)
      if (variables.s === 'bad') return Response.json({ message: 'Unavailable' }, { status: 503 })
      return Response.json({ data: { addReaction: { reaction: { content: variables.c } } } })
    }, () => assert.rejects(react(), /1 篇文章贴表情失败.*已成功 1 篇/))
    assert.deepEqual(mutated, ['bad', 'good'])
    await commitJournal()
    assert.match(fixture.read('journal').data.entries[0].what, /给 1 篇文章贴了表情/)
  } finally { fixture.close() }
})

// Exercise the actual CLI exit status with synthetic model and GitHub replies.
// No repository checkout, model credentials, or mail settings enter this fixture.
await test('reply, column and notes failures reach the workflow without discarding successful work', async () => {
  const fixture = await privateFixture()
  const cwd = fixture.directory
  const posts = join(cwd, 'source/_posts')
  const stub = join(cwd, 'offline.mjs')
  try {
    mkdirSync(posts, { recursive: true })
    writeFileSync(join(posts, 'post.md'), '---\ntitle: Example\ndate: 2020-01-01 10:00:00\n---\n'
      + ['a', 'b', 'c'].map(letter => letter.repeat(80)).join('\n\n'))
    writeFileSync(stub, `
      const connection = nodes => ({ nodes, pageInfo: { hasNextPage: false, hasPreviousPage: false } })
      const comments = ['bad', 'good'].map(id => ({
        id, author: { login: 'visitor' }, createdAt: new Date(Date.now() - 36000000).toISOString(),
        body: 'Question', replies: connection([])
      }))
      globalThis.fetch = async (url, options) => {
        if (url === 'https://fixture.invalid/chat/completions') {
          return Response.json({ choices: [{ finish_reason: 'stop', message: { content: process.env.ANSWER } }] })
        }
        if (url === 'https://fixture.invalid/2020/01/01/post/') return new Response('<div id="article-container">Post</div>')
        if (url !== 'https://api.github.com/graphql') throw new Error('Unexpected request')
        const { query, variables } = JSON.parse(options.body)
        if (!/mutation/.test(query)) {
          const post = { id: 'p', title: '2020/01/01/post/', reactions: connection([]), comments: connection(comments) }
          return Response.json({ data: { repository: { discussions: connection([post]) } } })
        }
        if (variables.r === 'bad') return Response.json({ message: 'Unavailable' }, { status: 503 })
        return Response.json({ data: { addDiscussionComment: { comment: { url: 'https://fixture.invalid/success' } } } })
      }
    `)
    const run = (action, answer) => spawnSync(process.execPath, ['--import', stub, resolve('tools/nanaly/run.mjs'), action], {
      cwd, encoding: 'utf8', timeout: 10000,
      env: { PATH: process.env.PATH, HOME: cwd, NANALY_PRIVATE_TEST_MODE: '1', NANALY_PRIVATE_TEST_DIR: cwd,
        GITHUB_TOKEN: 'fixture', SITE_URL: 'https://fixture.invalid', DEEPSEEK_API_BASE: 'https://fixture.invalid',
        DEEPSEEK_API_KEY: 'fixture', ANSWER: answer }
    })
    const reply = run('reply', 'Example reply')
    assert.equal(reply.status, 1, reply.stdout)
    assert.match(reply.stderr, /reply 失败.*1 条.*已成功 1 条/)
    assert.match(fixture.read('journal').data.entries[0].what, /回了 1 条/)
    const column = run('column', 'invalid-column-body')
    assert.equal(column.status, 1, column.stdout)
    assert.match(column.stderr, /column 失败.*格式/)
    assert.doesNotMatch(column.stdout + column.stderr, /invalid-column-body/)
    assert.deepEqual(readdirSync(posts), ['post.md'])
    const notes = run('notes', 'invalid-json')
    assert.equal(notes.status, 1, notes.stdout)
    assert.match(notes.stderr, /notes 失败.*1 篇/)
    const empty = run('notes', '{"notes":[]}')
    assert.equal(empty.status, 0, empty.stderr)
  } finally { fixture.close() }
})
