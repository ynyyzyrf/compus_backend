const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
function load(file, modules = {}, globals = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  const exports = {}
  vm.runInNewContext(outputText, { exports, require: name => modules[name], ...globals }, { filename: file })
  return exports
}

function loadPage(name, modules, wx, globals = {}) {
  let page
  load(`miniprogram/pages/${name}/${name}.ts`, modules, {
    Page: definition => { page = {
      ...definition,
      data: { ...definition.data },
      setData(patch, done) { Object.assign(this.data, patch); done?.() },
    } },
    wx,
    ...globals,
  })
  return page
}

const academics = load('miniprogram/utils/academic.ts')

function retryFixture() {
  const dialogs = []
  const sent = []
  const state = { status: 'declined', fail: false }
  const wx = { showModal: options => dialogs.push(options), showToast() {} }
  const actions = load('miniprogram/utils/connection-actions.ts', {
    '../services/connections': { sendConnectionRequest: async (id, message) => {
      sent.push([id, message])
      if (state.fail) throw new Error('网络暂时不可用')
      state.status = 'pending'
    } },
  }, { wx })
  const page = loadPage('connections', {
    '../../services/auth': { ensureLogin: async () => ({ id: 1 }) },
    '../../services/connections': {
      listConnections: async () => [{ peer_id: 2, name: '张明', status: state.status, incoming: false, unread: false }],
      markRequestsRead: async () => {},
    },
    '../../utils/connection-actions': actions,
    '../../utils/session': { session: { isGuest: () => false } },
  }, wx)
  return { page, dialogs, sent, state }
}

test('declined outgoing requests can be resent with a fresh message and refreshed pending status', async () => {
  const { page, dialogs, sent } = retryFixture()
  await page.load()
  const event = { currentTarget: { dataset: { id: 2 } } }
  const pending = page.retryRequest(event)
  assert.equal(page.data.busyId, 2)
  await page.retryRequest(event)
  assert.equal(dialogs.length, 1, 'rapid taps must not open another request dialog')
  await dialogs[0].success({ confirm: true, content: '  我们是同班同学  ' })
  await pending
  assert.deepEqual(sent, [[2, '我们是同班同学']])
  assert.equal(page.data.requests[0].status, 'pending')
  assert.equal(page.data.requests[0].statusLabel, '等待对方处理')
  assert.equal(page.data.busyId, 0)
})

test('cancelled or failed retries keep the declined request usable', async () => {
  const { page, dialogs, sent, state } = retryFixture()
  await page.load()
  const event = { currentTarget: { dataset: { id: 2 } } }
  let pending = page.retryRequest(event)
  await dialogs[0].success({ confirm: false })
  await pending
  assert.equal(page.data.busyId, 0)
  assert.equal(sent.length, 0)

  state.fail = true
  pending = page.retryRequest(event)
  await dialogs[1].success({ confirm: true, content: '你好' })
  await pending
  assert.equal(dialogs[2].title, '发送失败')
  assert.equal(page.data.requests[0].status, 'declined')
  assert.equal(page.data.busyId, 0)

  state.fail = false
  pending = page.retryRequest(event)
  await dialogs[3].success({ confirm: true, content: '重新申请' })
  await pending
  assert.equal(page.data.requests[0].status, 'pending')
})

test('retry handler ignores incoming, pending, accepted and unknown requests', async () => {
  const { page, dialogs } = retryFixture()
  for (const request of [
    { peer_id: 2, status: 'declined', incoming: true },
    { peer_id: 2, status: 'pending', incoming: false },
    { peer_id: 2, status: 'accepted', incoming: false },
  ]) {
    page.setData({ requests: [request] })
    await page.retryRequest({ currentTarget: { dataset: { id: 2 } } })
  }
  await page.retryRequest({ currentTarget: { dataset: { id: 999 } } })
  assert.equal(dialogs.length, 0)
})

const nodes = [
  { id: 1, name: '大学', type: 'school', parent_id: null },
  { id: 2, name: '工程学院', type: 'college', parent_id: 1 },
  { id: 3, name: '计算机系', type: 'department', parent_id: 2 },
  { id: 4, name: '软件工程', type: 'major', parent_id: 3 },
  { id: 5, name: '2班', type: 'class', parent_id: 4, entry_year: 2018 },
  { id: 6, name: '12班', type: 'class', parent_id: 4, entry_year: 2018 },
  { id: 7, name: '2017級1班', type: 'class', parent_id: 3 },
]

test('home shows activity previews and keeps pinned announcements separate without requesting relays', async () => {
  const navigation = []
  let relayRequests = 0
  const now = Date.now()
  const date = hours => new Date(now + hours * 3600000).toISOString()
  const activities = [
    { id: 1, status: 'finished', start_at: date(-20) },
    { id: 2, status: 'signing', start_at: date(24), signup_start_at: date(12), capacity: 20, signup_count: 0, cover_url: null },
    { id: 3, status: 'signing', start_at: date(16), signup_start_at: date(-10), capacity: 20, signup_count: 20 },
    { id: 4, status: 'upcoming', start_at: date(8), cover_url: 'https://example.com/activity-4.jpg' },
  ]
  const page = loadPage('home', {
    '../../services/activities': { listActivities: async () => activities },
    '../../services/articles': { listArticles: async () => [{ id: 1, is_pinned: true }, { id: 2 }] },
    '../../services/relays': { listRelays: async () => { relayRequests += 1; return [] } },
    '../../utils/session': { session: { getToken: () => 'test-session' } },
    '../../utils/i18n': { t: key => key },
  }, { navigateTo: options => navigation.push(options.url) })
  await page.fetchHomeContent()

  assert.equal(page.data.pinnedArticle.id, 1)
  assert.deepEqual(Array.from(page.data.latestArticles, item => item.id), [2])
  assert.deepEqual(Array.from(page.data.latestActivities, item => item.statusText), ['报名已截止', '名额已满', '报名未开始'])
  assert.deepEqual(Array.from(page.data.latestActivities, item => item.canSignUp), [false, false, false])
  assert.equal(page.data.latestActivities[0].previewUrl, 'https://example.com/activity-4.jpg')
  assert.equal(page.data.latestActivities[2].previewUrl, '/assets/campus-hero.jpg')
  page.onActivityPreviewError({ currentTarget: { dataset: { id: 4, src: 'https://example.com/activity-4.jpg' } } })
  assert.equal(page.data['latestActivities[0].previewUrl'], '/assets/campus-hero.jpg')
  assert.equal(relayRequests, 0)
  assert.equal(page.data.contentFailed, false)
  page.goActivityDetail({ currentTarget: { dataset: { id: 4 } } })
  assert.deepEqual(navigation, ['/pages/activity-detail/activity-detail?id=4'])
})

test('mine shows its relay dot only for active relays and skips relay requests for guests', async () => {
  const requests = []
  const user = { id: 1, name: '张明', role: 'super_admin' }
  const expired = { deadline: new Date(Date.now() - 3600000).toISOString() }
  let pages = [[expired]]
  let isGuest = false
  const relays = load('miniprogram/services/relays.ts', {
    './request': { request: async ({ url, silent }) => {
      const params = new URLSearchParams(url.split('?')[1])
      assert.equal(params.get('status'), 'open')
      assert.equal(silent, true)
      const page = Number(params.get('page'))
      requests.push(page)
      return pages[page - 1] ?? []
    } },
  })
  const mine = loadPage('mine', {
    '../../config/env': { IS_DEV: false },
    '../../services/auth': { ensureLogin: async () => user },
    '../../services/profile': { getMyProfile: async () => user },
    '../../services/connections': { connectionSummary: async () => null },
    '../../services/relays': relays,
    '../../services/affiliation': { getMyAffiliation: async () => ({ class_id: 4, org_path: '1班' }) },
    '../../utils/i18n': { locale: { get: () => 'zh-CN' }, t: key => key },
    '../../utils/session': { session: { isGuest: () => isGuest, getToken: () => isGuest ? '' : 'token', setUser() {} } },
  }, { setNavigationBarTitle() {} })

  await mine.refresh()
  assert.equal(mine.data.showRelayDot, false)

  pages = [Array(100).fill(expired), [{ deadline: null }]]
  await mine.refresh()
  assert.equal(mine.data.showRelayDot, true)

  isGuest = true
  await mine.refresh()
  assert.equal(mine.data.showRelayDot, false)
  assert.deepEqual(requests, [1, 1, 2])
})

test('home shortcut opens alumni search only for eligible directory users', async () => {
  const app = { globalData: {} }
  const globals = { getApp: () => app }
  const tabs = []
  let classId = null
  const home = loadPage('home', {}, { switchTab: options => tabs.push(options.url) }, globals)
  const directory = loadPage('directory', {
    '../../services/auth': { ensureLogin: async () => ({ id: 1 }) },
    '../../services/affiliation': { getMyAffiliation: async () => ({ class_id: classId }), getAffiliationOptions: async () => nodes },
    '../../services/directory': { getDirectoryTree: async () => ({ nodes, scope_level: 'class' }), searchMembers: async () => ({ items: [], total: 0 }) },
    '../../utils/academic': academics,
    '../../utils/session': { session: { isGuest: () => false } },
  }, {}, globals)

  home.goFindAlumni()
  await directory.init()
  assert.equal(directory.data.discover, false)
  assert.equal(directory.data.relation, '')
  assert.equal(app.globalData.openDirectoryDiscovery, undefined)

  classId = 5
  home.goFindAlumni()
  await directory.init()
  assert.equal(directory.data.discover, true)
  assert.equal(directory.data.relation, 'class')
  assert.equal(app.globalData.openDirectoryDiscovery, undefined)
  assert.deepEqual(tabs, ['/pages/directory/directory', '/pages/directory/directory'])
})

test('relation filters explain missing class affiliation without requesting unrelated members', () => {
  const notices = []
  let searches = 0
  const page = loadPage('directory', {
    '../../services/directory': { searchMembers: () => { searches += 1 } },
  }, { showToast: options => notices.push(options.title) })
  page.changeRelation({ currentTarget: { dataset: { id: 'class' } } })
  assert.deepEqual(notices, ['请先确认所属班级后使用筛选'])
  assert.equal(searches, 0)
})

test('finding a class handles legacy paths and submits the exact matching class', async () => {
  const sent = []
  const page = loadPage('org-select', {
    '../../services/auth': { ensureLogin: async () => ({ id: 9, name: '未命名校友' }) },
    '../../services/affiliation': {
      getMyAffiliation: async () => ({}),
      getAffiliationOptions: async () => nodes,
      submitAffiliation: async (id, name) => {
        sent.push([id, name])
        return { pending_org_path: '软件工程 · 2018级 2班' }
      },
    },
    '../../utils/session': { session: { isGuest: () => false, getUser: () => null } },
    '../../utils/academic': academics,
  }, { pageScrollTo() {}, showToast() {}, setNavigationBarTitle() {} })
  await page.load()
  assert.equal(page.data.classes.length, 3)
  page.search({ detail: { value: '2018 软件工程 2 班' } })
  assert.equal(page.data.shown.length, 1)
  assert.equal(page.data.shown[0].id, 5)
  page.choose({ currentTarget: { dataset: { id: 5 } } })
  assert.equal(page.data.step, 'select')
  await page.submit()
  assert.equal(sent.length, 0, 'choosing a class must not submit an application')
  page.nextStep()
  assert.equal(page.data.step, 'confirm')
  page.onNameInput({ detail: { value: ' 张明 ' } })
  await page.submit()
  assert.deepEqual(sent, [[5, '张明']])
  assert.match(page.data.pendingPath, /软件工程/)
  assert.equal(page.data.step, 'pending')
})

test('class confirmation preserves the draft on reselect and clears a selection excluded by filters', () => {
  const page = loadPage('org-select', {
    '../../utils/academic': academics,
  }, { setNavigationBarTitle() {}, pageScrollTo() {} })
  page.setData({ classes: academics.academicClasses(nodes), loading: false })
  page.filter()
  page.nextStep()
  assert.equal(page.data.step, 'select')
  page.choose({ currentTarget: { dataset: { id: 5 } } })
  page.nextStep()
  page.onNameInput({ detail: { value: '张明' } })
  page.reselect()
  assert.equal(page.data.step, 'select')
  assert.equal(page.data.chosen.id, 5)
  assert.equal(page.data.name, '张明')
  page.search({ detail: { value: '12班' } })
  assert.equal(page.data.chosen, null)
  page.nextStep()
  assert.equal(page.data.step, 'select')
})

test('keyword and academic filters are sent together; a discovery card does not open a full profile', async () => {
  const queries = []
  const friendRequests = []
  const navigation = []
  const page = loadPage('directory', {
    '../../services/auth': { ensureLogin: async () => ({ id: 1 }) },
    '../../services/affiliation': {},
    '../../services/directory': {
      searchMembers: async (...args) => {
        queries.push(args)
        return { items: [{ id: 8, name: '张明', can_view_profile: false }], total: 1 }
      },
    },
    '../../utils/academic': academics,
    '../../utils/connection-actions': { requestAlumniContact: (...args) => friendRequests.push(args) },
    '../../utils/session': {},
  }, { navigateTo: opts => navigation.push(opts.url) })
  page.setData({ userId: 1, eligible: true, discover: true, keyword: '张明' })
  page.onFilter({ detail: { entry_year: 2018, major_id: 4 } })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(queries[0], ['张明', 1, 20, { entry_year: 2018, major_id: 4 }, true, 'all', 'class'])
  page.changeRelation({ currentTarget: { dataset: { id: 'year' } } })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(queries[1], ['张明', 1, 20, { entry_year: 2018, major_id: 4 }, true, 'all', 'year'])
  page.changeRelation({ currentTarget: { dataset: { id: 'year' } } })
  assert.equal(page.data.relation, 'year')
  assert.equal(queries.length, 2)
  page.onMemberTap({ currentTarget: { dataset: { id: 8 } } })
  assert.deepEqual(friendRequests, [[8, '张明']])
  assert.deepEqual(navigation, [])
})

test('personal profile selects the complete default English name without saving generated pinyin as a custom name', async () => {
  const page = loadPage('profile-edit', {
    '../../services/profile': { getMyProfile: async () => ({ name: '黄康婷', name_en: null, name_en_display: 'KANGTING HUANG' }) },
    '../../utils/i18n': { locale: { get: () => 'zh-CN' } },
  }, {})
  await page.load()
  assert.equal(page.data.nameEnDraft, 'KANGTING HUANG')
  assert.equal(page._buildPayload().name_en, null)
  page.onNameEnFocus()
  assert.equal(page.data.nameEnSelectionEnd, 'KANGTING HUANG'.length)
  page.onNameEn({ detail: { value: 'KATIE HUANG' } })
  assert.equal(page.data['profile.name_en'], 'KATIE HUANG')
  assert.equal(page.data.nameEnSelectionEnd, -1)
  page.onNameEnBlur()
  page.onNameEnFocus()
  assert.equal(page.data.nameEnSelectionEnd, 'KATIE HUANG'.length)
  page.onNameEn({ detail: { value: '' } })
  page.data.profile.name_en = page.data['profile.name_en']
  assert.equal(page._buildPayload().name_en, null)
})

test('mine personal card opens the profile editor', () => {
  const navigation = []
  const mine = loadPage('mine', {
    '../../config/env': { IS_DEV: false },
    '../../utils/i18n': { locale: { get: () => 'zh-CN' } },
  }, { navigateTo: ({ url }) => navigation.push(url) })
  mine.goProfileCard()
  assert.deepEqual(navigation, ['/pages/profile-edit/profile-edit'])
})

test('friend cards open messages while non-friends and own cards do not', async () => {
  const navigation = []
  let member = { id: 8, name: '张晨', is_friend: true }
  let fail = false
  const screen = loadPage('member-detail', {
    '../../services/directory': { getMember: async () => { if (fail) throw Error('load failed'); return member } },
    '../../services/connections': { connectionSummary: async () => ({ eligible: true }) },
    '../../utils/i18n': { locale: { get: () => 'zh-CN' }, t: key => key },
    '../../utils/session': { session: { getUser: () => ({ id: 2 }) } },
  }, { setNavigationBarTitle() {}, showToast() {}, navigateTo: value => navigation.push(value.url) })
  await screen.load(8)
  assert.equal(screen.data.canMessage, true)
  assert.equal(screen.data.canAdd, false)
  screen.openMessages()
  assert.deepEqual(navigation, ['/pages/friend-messages/friend-messages?id=8'])
  member = { ...member, is_friend: false }
  await screen.load(8)
  screen.openMessages()
  assert.equal(screen.data.canMessage, false)
  assert.equal(screen.data.canAdd, true)
  member = { ...member, id: 2, is_friend: true }
  await screen.load(2)
  screen.openMessages()
  assert.equal(screen.data.canMessage, false)
  fail = true
  await screen.load(8)
  assert.equal(screen.data.canMessage, false)
  assert.equal(navigation.length, 1)
})

test('retries a friend message with the same client id and clears the draft after success', async () => {
  const calls = []
  const page = loadPage('friend-messages', {
    '../../services/connections': { sendFriendMessage: async (peer, message, id) => {
      calls.push({ peer, message, id })
      if (calls.length === 1) throw new Error('connection interrupted')
      return { id: 1, message, sender_id: 3, created_at: '2026-11-24T08:00:00Z' }
    } },
    '../../utils/session': { session: { getUser: () => ({ id: 3 }) } },
  }, { showToast() {} })
  page.setData({ ready: true, peerId: 8, draft: '周末见' })
  await page.send()
  assert.equal(page.data.draft, '周末见')
  await page.send()
  assert.deepEqual(calls[0], calls[1])
  assert.equal(page.data.draft, '')
  assert.equal(page.data.messages.length, 1)
})

test('class invitation goes through login and selects only a valid class without submitting', async () => {
  const invite = load('miniprogram/utils/invitation.ts').classInvitation(5, '软件工程2班')
  assert.equal(invite.path, '/pages/login/login?invite=5')
  const routes = []
  let status = {}
  const modules = {
    '../../config/env': { IS_DEV: false },
    '../../utils/i18n': { locale: { get: () => 'zh-CN' } },
    '../../utils/academic': academics,
    '../../services/auth': { ensureLogin: async () => ({ id: 9, name: '未命名校友' }) },
    '../../utils/session': { session: { getUser: () => ({ id: 9 }), isGuest: () => false } },
    '../../services/affiliation': { getMyAffiliation: async () => status, getAffiliationOptions: async () => nodes },
  }
  const wx = {
    redirectTo: o => routes.push(o.url), switchTab: o => routes.push(o.url),
    showToast() {}, setNavigationBarTitle() {}, pageScrollTo() {},
  }
  const login = loadPage('login', modules, wx)
  login.onLoad({ invite: '5' })
  await login.routeAfterLogin()
  assert.equal(routes.pop(), '/pages/org-select/org-select?invite=5')
  const page = loadPage('org-select', modules, wx)
  page.onLoad({ invite: '5' })
  await page.load()
  assert.equal(page.data.chosen.id, 5)
  assert.equal(page.data.step, 'confirm')
  page.reselect()
  await page.load()
  assert.equal(page.data.step, 'select')
  page.onLoad({ invite: '999' })
  await page.load()
  assert.equal(page.data.chosen, null)
  assert.equal(page.data.step, 'select')
  status = { pending_class_id: 3 }
  await login.routeAfterLogin()
  assert.equal(routes.pop(), '/pages/org-select/org-select')
  status = { class_id: 4 }
  await login.routeAfterLogin()
  assert.equal(routes.pop(), '/pages/home/home')
})

test('album posts actual media and cancellation is silent', async () => {
  let file = ''
  const events = []
  const page = loadPage('activity-album', {
    '../../utils/i18n': { locale: { get: () => 'zh-CN' } },
    '../../services/photos': { listActivityPhotos: async () => [] },
    '../../services/images': {
      chooseImage: async () => file,
      uploadImage: async (path, file) => { events.push([path, file]); return { status: 'pending' } },
    },
  }, { showToast: o => events.push(o.title) })
  page.setData({ activityId: 6 })
  await page.onUpload()
  assert.equal(events.length, 0)
  file = 'wxfile://tmp/a.jpg'
  await page.onUpload()
  assert.deepEqual(events, [['/activities/6/photos/upload', file], '已提交审核'])
  assert.equal(page.data.uploading, false)
})

test('only authenticated database images use the download token and racing accounts cannot share results', async () => {
  let token = 'one'
  const calls = []
  const service = load('miniprogram/services/images.ts', {
    '../config/env': { BASE_URL: 'https://example.com/api/v1' },
    '../utils/session': { session: { getToken: () => token } },
  }, { wx: { downloadFile: opts => calls.push(opts) } })
  const external = 'https://example.org/cover.jpg'
  assert.equal(await service.resolveImage(external), external)
  const path = '/images/4232e6bd-a215-4496-8ed5-827284ad68cf'
  const first = service.resolveImage(path)
  assert.equal(service.resolveImage(path), first)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].header.Authorization, 'Bearer one')
  token = 'two'
  const second = service.resolveImage(path)
  calls[0].success({ statusCode: 200, tempFilePath: 'one.jpg' })
  await assert.rejects(first)
  calls[1].success({ statusCode: 200, tempFilePath: 'two.jpg' })
  assert.equal(await second, 'two.jpg')
})

test('tab bar shows incoming requests or messages and clears after reading', async () => {
  let definition
  let summary = { unread: 0, unread_messages: 2 }
  const updates = []
  load('miniprogram/custom-tab-bar/index.ts', {
    '../services/connections': { connectionSummary: async () => summary },
    '../utils/session': { session: { isGuest: () => false, getToken: () => 'session' } },
    '../utils/i18n': { t: key => key },
  }, { Component: obj => { definition = obj }, getCurrentPages: () => [] })
  const tab = { ...definition.methods, setData: data => updates.push(data.hasUnread) }
  await tab.refreshBadge()
  summary = { unread: 1, unread_messages: 0 }
  await tab.refreshBadge()
  summary = { unread: 0, unread_messages: 0 }
  await tab.refreshBadge()
  assert.deepEqual(updates, [true, true, false])
})
test('reminders never prompt on load and only persist an explicit opt-in', async () => {
  let def
  let choice = 'reject'
  const prompts = []
  const writes = []
  const wx = { showToast() {}, requestSubscribeMessage: async opts => {
    prompts.push(opts.tmplIds[0])
    return { approved: choice }
  } }
  load('miniprogram/components/reminders/index.ts', {
    '../../utils/session': { session: { getUser: () => ({ id: 17 }) } },
    '../../services/request': { request: async opts => {
      if (opts.method === 'PUT') { writes.push(opts.data.accepted); return }
      return [{ kind: 'request', template_id: 'approved', active: false }, { kind: 'review', template_id: 'review' }]
    } },
  }, { Component: d => { def = d }, wx })
  const panel = { ...def.methods, data: { ...def.data, review: false }, setData(patch) { Object.assign(this.data, patch) } }
  const tap = { currentTarget: { dataset: { kind: 'request' } } }
  await panel.load()
  assert.equal(panel.data.items.length, 1)
  assert.equal(prompts.length, 0)
  await panel.toggle(tap)
  assert.equal(writes.length, 0)
  choice = 'accept'
  await panel.toggle(tap)
  await panel.toggle(tap)
  assert.deepEqual(writes, [true, false])
  assert.deepEqual(prompts, ['approved', 'approved'])
})

const localTime = load('miniprogram/utils/local-time.ts')

test('date and time selection round trips local minutes and rejects incomplete values', () => {
  const iso = '2026-12-13T15:02:00.000Z'
  assert.equal(localTime.minuteIso(localTime.localMinute(iso)), iso)
  for (const value of ['', '2026-01-03T', 'T11:23', '2026-02-29T08:30', '2026-04-20T25:00']) {
    assert.equal(localTime.minuteIso(value), '')
  }
  let component
  load('miniprogram/components/date-time/index.ts', {}, { Component: c => { component = c } })
  const instance = {
    data: { day: '', time: '', dateOnly: false },
    setData(data) { Object.assign(this.data, data) },
    triggerEvent(event, detail) {
      assert.equal(event, 'change')
      this.value = detail.value
      component.observers.value.call(this, detail.value)
    },
  }
  const pick = (part, value) => component.methods.pick.call(instance, { currentTarget: { dataset: { part } }, detail: { value } })
  pick('time', '12:34')
  pick('day', '2026-12-13')
  assert.equal(instance.value, '2026-12-13T12:34')
  component.methods.clear.call(instance)
  assert.equal(instance.value, '')
  instance.data.dateOnly = true
  pick('day', '2001-02-03')
  assert.equal(instance.value, '2001-02-03')
})

test('activity editor blocks inverted or incomplete times before publishing', async () => {
  const messages = []
  const page = loadPage('admin-activity-editor', {
    '../../utils/local-time': localTime,
    '../../services/activities': { adminCreateActivity: assert.fail },
  }, { showToast: opt => messages.push(opt.title) })
  Object.assign(page.data.form, {
    title: '校友日', location: '图书馆', start_at: '2026-12-13T10:00', end_at: '2026-12-13T09:00',
    signup_start_at: '2026-12-11T08:00', signup_end_at: '2026-12-12T11:00',
  })
  await page.onSave()
  page.data.form.end_at = '2026-12-13T'
  await page.onSave()
  page.data.form.end_at = '2026-12-13T15:00'
  page.data.form.signup_end_at = '2026-12-14T08:00'
  await page.onSave()
  assert.deepEqual(messages, ['结束时间需晚于开始时间', '请填写完整时间', '报名截止不能晚于活动结束'])
})

test('poster uses activity cover, exports full width and only advertises a real code', async () => {
  for (const code of ['', 'wxfile://code']) {
    const images = [], lines = []
    const ctx = {
      setFillStyle() {}, fillRect() {}, setFontSize() {}, measureText: text => ({ width: text.length * 18 }),
      drawImage: path => images.push(path), fillText: text => lines.push(text), draw: (_, done) => done(),
    }
    const page = loadPage('activity-poster', {
      '../../utils/local-time': localTime,
      '../../services/images': { downloadPosterCode: async () => code, resolveImage: async () => 'wxfile://cover' },
      '../../services/activities': { getActivity: async id => ({
        id, cover_url: '/images/cover', title: '校友返校日'.repeat(10), location: '图书馆', status: 'signing',
      }) },
    }, {
      getImageInfo: async ({ src }) => ({ path: src, width: 600, height: 400 }),
      createCanvasContext: () => ctx,
      canvasToTempFilePath: async opts => { assert.equal(opts.destWidth, 750); return { tempFilePath: 'wxfile://poster' } },
    })
    page.setData({ id: 37 })
    await page.load()
    assert.equal(page.data.posterPath, 'wxfile://poster')
    assert.equal(page.onShareAppMessage().path, '/pages/login/login?activity=37')
    assert.deepEqual(images, code ? ['wxfile://cover', code] : ['wxfile://cover'])
    assert.equal(lines.includes('微信扫码查看活动'), !!code)
    assert.ok(lines.some(line => line.endsWith('…')))
  }
})

test('poster links and scanned scenes reach the shared activity after login', async () => {
  for (const options of [{ scene: 'a37' }, { activity: '37' }]) {
    const urls = []
    const page = loadPage('login', {
      '../../config/env': { IS_DEV: true },
      '../../utils/session': { session: { getUser: () => ({ id: 1 }) } },
      '../../utils/i18n': { locale: { get: () => 'zh-CN' } },
    }, { redirectTo: opts => urls.push(opts.url) })
    page.onLoad(options)
    await page.routeAfterLogin()
    assert.deepEqual(urls, ['/pages/activity-detail/activity-detail?id=37'])
  }
})

test('check-in QR fallback never leaves a stale credential after a failed refresh', async () => {
  let failed = false
  const page = loadPage('admin-activity-checkin', {
    '../../services/activities': { adminIssueCheckinCode: async () => {
      if (failed) throw Error('offline')
      return { token: 'test', qr_data_url: 'data:image/png;base64,test', expires_at: '2026-12-13T08:00Z' }
    } },
  }, { showToast() {} })
  page.onLoad({ id: '42' })
  await page.refresh()
  assert.ok(page.data.qr)
  page.onImageError()
  assert.equal(page.data.qr, '')
  assert.equal(page.data.token, 'test')
  failed = true
  await page.refresh()
  assert.equal(page.data.token, '')
  assert.equal(page.data.qr, '')
})

test('assistant chat accommodates both keyboard overlay and resized window', () => {
  let height = 740
  const page = loadPage('admin-ai', {
    '../../utils/i18n': { locale: { get: () => 'zh-CN' }, t: key => key },
  }, { setNavigationBarTitle() {}, getWindowInfo: () => ({ windowHeight: height }), nextTick: fn => fn() })
  page.onShow()
  page.onFocus()
  page.onKeyboard({ detail: { height: 300 } })
  assert.equal(page.data.viewportHeight, 440)
  height = 440
  page.onResize({ size: { windowHeight: height } })
  page.onKeyboard({ detail: { height: 300 } })
  assert.equal(page.data.viewportHeight, 440)
  page.onBlur()
  height = 740
  page.onKeyboard({ detail: { height: 0 } })
  assert.equal(page.data.viewportHeight, 740)
})
