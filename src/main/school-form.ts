export const LOGIN_KIND = `(() => {
  const password = document.querySelector('input[type="password"]')
  if (!password) return document.querySelector('#password-input') ? 'pending' : 'none'
  const skip = new Set(['hidden', 'password', 'submit', 'button', 'checkbox', 'radio', 'image', 'file'])
  function visible(el) {
    const style = getComputedStyle(el)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  function texts(root) {
    return [...root.querySelectorAll('input')].filter((el) => {
      const type = (el.getAttribute('type') || 'text').toLowerCase()
      if (skip.has(type)) return false
      return visible(el)
    })
  }
  function marked(root) {
    return [...root.querySelectorAll('input, img, canvas')].some((el) => {
      if (!visible(el)) return false
      return /验证码|captcha|verifycode/i.test(
        (el.getAttribute('name') || '') + (el.getAttribute('id') || '') + (el.getAttribute('placeholder') || '') + (el.getAttribute('alt') || '') + (el.getAttribute('src') || '')
      )
    })
  }
  let node = password.parentElement
  while (node) {
    const fields = texts(node)
    if (fields.length === 1) return marked(node) ? 'captcha' : 'password'
    if (fields.length > 1 && fields.length <= 4 && marked(node)) return 'captcha'
    if (fields.length > 4) return 'unsupported'
    node = node.parentElement
  }
  return 'unsupported'
})()`

export const SECTION_URLS = `(() => {
  const found = []
  for (const key of Object.getOwnPropertyNames(window)) {
    let value
    try { value = window[key] } catch (error) { continue }
    if (typeof value !== 'string' || value.length < 8 || value.length > 300) continue
    if (!/^https?:\\/\\//i.test(value)) continue
    found.push(value)
    if (found.length >= 40) break
  }
  return found
})()`

export function stayedOn(current: string, requested: string): boolean {
  let here: URL
  let wanted: URL
  try {
    here = new URL(current)
    wanted = new URL(requested)
  } catch {
    return false
  }
  if (here.origin !== wanted.origin || here.pathname !== wanted.pathname) return false
  if (!wanted.hash) return here.search === wanted.search
  const asked = new URLSearchParams(wanted.hash.slice(1))
  const got = new URLSearchParams(here.hash.slice(1))
  const pim = asked.get('pim_id')
  if (pim && got.get('pim_id') !== pim) return false
  const act = asked.get('act')
  if (act) return act === got.get('act')
  if (pim) return true
  return here.hash === wanted.hash
}

export function samePortal(itemUrl: string, sourceUrl: string): boolean {
  try {
    const item = new URL(itemUrl)
    const source = new URL(sourceUrl)
    return source.pathname === item.pathname || source.pathname.endsWith(item.pathname) || item.pathname.endsWith(source.pathname)
  } catch {
    return false
  }
}

export function noticeOnSource(itemUrl: string, sourceUrl: string): string {
  let item: URL
  let source: URL
  try {
    item = new URL(itemUrl)
    source = new URL(sourceUrl)
  } catch {
    return itemUrl
  }
  if (!item.hash) return itemUrl
  if (source.pathname !== item.pathname && !source.pathname.endsWith(item.pathname)) return itemUrl
  return `${source.origin}${source.pathname}${source.search}${item.hash}`
}

export function noticeId(address: string): string | null {
  try {
    const id = new URLSearchParams(new URL(address).hash.slice(1)).get('pim_id')
    return id && id.trim() ? id.trim() : null
  } catch {
    return null
  }
}

export function noticeClickScript(pimId: string): string {
  const id = JSON.stringify(pimId)
  return `(() => {
    const id = ${id}
    const row = [...document.querySelectorAll("li[resource_id]")].find((node) => node.getAttribute("resource_id") === id)
    if (!row) return false
    const target = row.querySelector(".contents-item-title") || row
    target.click()
    row.click()
    return true
  })()`
}

export function plainNoticeHtml(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

export function noticeJsonText(raw: string): string {
  const trimmed = raw.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return ''
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1)) as { result?: unknown }
    return typeof parsed.result === 'string' ? plainNoticeHtml(parsed.result) : ''
  } catch {
    return ''
  }
}

export type PlatformPimData = {
  CATEGORY_TYPE_ID?: unknown
  PIM_CONTENT?: unknown
  CONTENT_URL?: unknown
}

export function noticeUploadAbs(pageHref: string, uploadBase: string, path: string, slash: boolean): string {
  const value = String(path || '').trim()
  if (!value) return ''
  if (/^https?:\/\//i.test(value)) return value
  const base = uploadBase || ''
  const joined = slash ? `${base.replace(/\/$/, '')}/${value.replace(/^\//, '')}` : `${base}${value}`
  try {
    return new URL(joined, pageHref).href
  } catch {
    return ''
  }
}

export function noticeInlineUsable(text: string): boolean {
  if (text.length < 20) return false
  if (/uploadfiles|\/pim\/|https?:\/\//i.test(text)) return false
  if (!/[\u4e00-\u9fff]/.test(text)) return false
  if (text.includes('首页') && (text.includes('办事大厅') || text.includes('待办中心'))) return false
  if (text.length < 80 && /\d{4}-\d{2}-\d{2}/.test(text) && !/[。！？]/.test(text)) return false
  return !(text.includes('您可以拖动模块') || (text.includes('全部信息') && text.includes('收起')))
}

export function platformPimFollowUp(
  data: PlatformPimData,
  pageHref: string,
  uploadBase: string,
): { text?: string; jsonUrl?: string; pdfUrl?: string } {
  const category = String(data.CATEGORY_TYPE_ID || '')
  const content = String(data.PIM_CONTENT || '')
  const contentUrl = String(data.CONTENT_URL || '')
  if (category === '2' || (/uploadfiles/i.test(content) && /\.pdf(\?|$)/i.test(content))) {
    const pdfUrl = noticeUploadAbs(pageHref, uploadBase, content, false)
    return pdfUrl ? { pdfUrl } : {}
  }
  const inline = plainNoticeHtml(content)
  if (noticeInlineUsable(inline)) return { text: inline.slice(0, 800) }
  const jsonUrl = noticeUploadAbs(pageHref, uploadBase, contentUrl, true)
  return jsonUrl ? { jsonUrl } : {}
}

export const NOTICE_PORTAL_CONTEXT = `(() => {
  const prefix = typeof contextpath === "string" ? contextpath.replace(/\\/$/, "") : ""
  if (!prefix) return ""
  const website = String((window.nup && nup.allPim && nup.allPim.website) || "0")
  const uploadBase = typeof uploadfiles_path === "string" ? uploadfiles_path : ""
  return JSON.stringify({ prefix, website, uploadBase })
})()`

export function noticeApiFetchScript(pimId: string): string {
  const id = JSON.stringify(pimId)
  return `(async () => {
    const id = ${id}
    const prefix = typeof contextpath === "string" ? contextpath.replace(/\\/$/, "") : ""
    if (!prefix) return ""
    const website = String((window.nup && nup.allPim && nup.allPim.website) || "0")
    const param = { RESOURCE_ID: id, IS_WEBSITE: website }
    async function postJson() {
      const response = await fetch(prefix + "/allPim/getPlatformPimDetail", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json;charset=UTF-8" },
        body: JSON.stringify(param)
      })
      return response.ok ? await response.text() : ""
    }
    async function postForm() {
      const response = await fetch(prefix + "/allPim/getPlatformPimDetail", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: new URLSearchParams(param).toString()
      })
      return response.ok ? await response.text() : ""
    }
    async function legacyAjax() {
      if (!window.Util || typeof Util.ajax !== "function") return ""
      return await new Promise((resolve) => {
        try {
          Util.ajax({
            url: prefix + "/allPim/getPlatformPimDetail",
            param,
            success: function(result) {
              resolve(result ? JSON.stringify(result) : "")
            },
            error: function() {
              resolve("")
            }
          })
        } catch (error) {
          resolve("")
        }
      })
    }
    try {
      const form = await postForm()
      if (form && form.includes("\\"code\\"")) return form
      const json = await postJson()
      if (json && json.includes("\\"code\\"")) return json
      const ajax = await legacyAjax()
      if (ajax && ajax.includes("\\"code\\"")) return ajax
      return form || json || ajax || ""
    } catch (error) {
      return ""
    }
  })()`
}

export function noticeFetchScript(pimId: string): string {
  const id = JSON.stringify(pimId)
  return `(() => {
    const id = ${id}
    function cleanHtml(value) {
      const box = document.createElement("div")
      box.innerHTML = String(value || "")
      return (box.innerText || box.textContent || "").replace(/\\s+/g, " ").trim()
    }
    function usable(text) {
      if (text.length < 20) return false
      if (/uploadfiles|\\/pim\\/|https?:\\/\\//i.test(text)) return false
      if (!/[\\u4e00-\\u9fff]/.test(text)) return false
      if (text.includes("首页") && (text.includes("办事大厅") || text.includes("待办中心"))) return false
      if (text.length < 80 && /\\d{4}-\\d{2}-\\d{2}/.test(text) && !/[。！？]/.test(text)) return false
      return !(text.includes("您可以拖动模块") || (text.includes("全部信息") && text.includes("收起")))
    }
    function ajax(url, param) {
      if (!window.Util || typeof Util.ajax !== "function") return null
      let body = null
      try {
        Util.ajax({
          url,
          async: false,
          param,
          success: function(result) { body = result },
          error: function() { body = null }
        })
      } catch (error) {
        return null
      }
      return body
    }
    function abs(path, slash) {
      const value = String(path || "")
      if (!value) return ""
      if (/^https?:\\/\\//i.test(value)) return value
      const base = typeof uploadfiles_path === "string" ? uploadfiles_path : ""
      const joined = slash ? base.replace(/\\/$/, "") + "/" + value.replace(/^\\//, "") : base + value
      try { return new URL(joined, location.href).href } catch (error) { return "" }
    }
    const prefix = typeof contextpath === "string" ? contextpath.replace(/\\/$/, "") : ""
    if (!prefix) return ""
    const website = String((window.nup && nup.allPim && nup.allPim.website) || "0")
    const detail = ajax(prefix + "/allPim/getPlatformPimDetail", { RESOURCE_ID: id, IS_WEBSITE: website })
    const data = detail && (detail.code == 200 || detail.code === "200") ? detail.data : null
    if (!data || typeof data !== "object") return ""
    const category = String(data.CATEGORY_TYPE_ID || "")
    const content = String(data.PIM_CONTENT || "")
    const contentUrl = String(data.CONTENT_URL || "")
    if (category === "2" || (/uploadfiles/i.test(content) && /\\.pdf(\\?|$)/i.test(content))) {
      const pdfUrl = abs(content, false)
      return pdfUrl ? JSON.stringify({ pdfUrl }) : ""
    }
    const inline = cleanHtml(content)
    if (usable(inline)) return JSON.stringify({ text: inline.slice(0, 800) })
    const jsonUrl = abs(contentUrl, true)
    return jsonUrl ? JSON.stringify({ jsonUrl }) : ""
  })()`
}

export function noticePageStateScript(pimId: string): string {
  const id = JSON.stringify(pimId)
  return `(() => {
    const id = ${id}
    if (document.querySelector('input[type="password"]')) return "login"
    const rows = [...document.querySelectorAll("li[resource_id].contents-details-list-item, li[name='pim_title'][resource_id]")].filter((node) => {
      const style = getComputedStyle(node)
      return style.display !== "none" && style.visibility !== "hidden"
    })
    if (rows.length) return "list"
    const hash = new URLSearchParams((location.hash || "").replace(/^#/, ""))
    if (hash.get("pim_id") === id) return "detail"
    return "other"
  })()`
}

export function noticeHashScript(hash: string): string {
  const value = JSON.stringify(hash.startsWith("#") ? hash : `#${hash}`)
  return `(() => {
    location.hash = ${value}
    try {
      window.dispatchEvent(new HashChangeEvent("hashchange"))
    } catch (error) {
      window.dispatchEvent(new Event("hashchange"))
    }
    return location.hash
  })()`
}

export function noticeDetailScript(pimId: string): string {
  const id = JSON.stringify(pimId)
  return `(() => {
    const id = ${id}
    const rows = document.querySelectorAll("li[resource_id].contents-details-list-item, li[name='pim_title'][resource_id]")
    if (!rows.length) return ""
    let act = ""
    const jq = window.jQuery
    if (jq && typeof jq._data === "function") {
      const events = jq._data(rows[0], "events")
      const handler = events && events.click && events.click[0] && events.click[0].handler
      const matched = String(handler || "").match(/act=([A-Za-z0-9_-]+)/)
      if (matched) act = matched[1]
    }
    if (!act) return ""
    const pim = (window.nup && window.nup.allPim) || {}
    const home = typeof homeUrl === "string" ? homeUrl : ""
    let page = location.href.split("#")[0]
    if (home) {
      try {
        const resolved = new URL(home, location.href)
        const onPortal = location.pathname === resolved.pathname || location.pathname.endsWith(resolved.pathname)
        if (!onPortal) page = resolved.href.split("#")[0]
      } catch (error) {}
    }
    const hash = ["act=" + act, "contentid=" + (pim.contentid || ""), "ownerid=" + (pim.ownerid || ""), "typeid=" + (pim.typeid || ""), "website=" + (pim.website || ""), "rid=" + (pim.rid || ""), "pim_id=" + id].join("&")
    return page + "#" + hash
  })()`
}

export function portalEntry(title: string, items: { title: string; url: string }[]): string | null {
  if (!/登录|身份认证/.test(title)) return null
  const door = items.find((item) => item.title.includes('门户'))
  return door?.url ?? null
}

export function sameSiteSection(candidates: unknown, pageUrl: string): string | null {
  if (!Array.isArray(candidates)) return null
  let page: URL
  try {
    page = new URL(pageUrl)
  } catch {
    return null
  }
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    let url: URL
    try {
      url = new URL(candidate)
    } catch {
      continue
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    if (url.host !== page.host || url.href === page.href) continue
    const marker = `${url.pathname}${url.search}`.toLowerCase()
    if (!/pim|notice|news|announce|information/.test(marker)) continue
    return url.href
  }
  return null
}

export const MONTH_NOTICES = `(() => {
  if (typeof contextpath !== "string" || !window.Util || typeof Util.ajax !== "function" || !window.nup || !nup.allPim) return null
  const end = new Date()
  const start = new Date(end.getTime() - 31 * 24 * 60 * 60 * 1000)
  function day(date) {
    const month = String(date.getMonth() + 1).padStart(2, "0")
    const dateNum = String(date.getDate()).padStart(2, "0")
    return date.getFullYear() + "-" + month + "-" + dateNum
  }
  function clean(value) {
    return (value || "").replace(/\\s+/g, " ").trim()
  }
  let body = null
  try {
    Util.ajax({
      url: contextpath.replace(/\\/$/, "") + "/allPim/getPlatformPimList",
      async: false,
      param: {
        pageNum: 1,
        pageSize: 40,
        BELONG_TYPE_ID: nup.allPim.typeid || "all",
        TYPE_ID: "",
        OWNERID: "",
        CONTENTID: "",
        START_TIME: day(start),
        END_TIME: day(end)
      },
      success: function(result) { body = result },
      error: function() { body = null }
    })
  } catch (error) {
    return null
  }
  const list = body && body.code === 200 && body.data && Array.isArray(body.data.list) ? body.data.list : null
  if (!list) return null
  const rows = document.querySelectorAll("li[resource_id].contents-details-list-item, li[name='pim_title'][resource_id]")
  let act = ""
  const jq = window.jQuery
  if (rows.length && jq && typeof jq._data === "function") {
    const events = jq._data(rows[0], "events")
    const handler = events && events.click && events.click[0] && events.click[0].handler
    const matched = String(handler || "").match(/act=([A-Za-z0-9_-]+)/)
    if (matched) act = matched[1]
  }
  const pim = nup.allPim || {}
  const home = typeof homeUrl === "string" ? homeUrl : ""
  let page = location.href.split("#")[0]
  if (home) {
    try {
      const resolved = new URL(home, location.href)
      const onPortal = location.pathname === resolved.pathname || location.pathname.endsWith(resolved.pathname)
      if (!onPortal) page = resolved.href.split("#")[0]
    } catch (error) {}
  }
  const items = []
  const seen = new Set()
  for (const row of list) {
    const title = clean(row && row.PIM_TITLE)
    const id = row && row.RESOURCE_ID ? String(row.RESOURCE_ID) : ""
    if (title.length < 4 || title.length > 200 || !id || seen.has(id)) continue
    seen.add(id)
    const hash = act
      ? ["act=" + act, "contentid=" + (pim.contentid || ""), "ownerid=" + (pim.ownerid || ""), "typeid=" + (pim.typeid || ""), "website=" + (pim.website || ""), "rid=" + (pim.rid || ""), "pim_id=" + id].join("&")
      : "pim_id=" + id
    const url = page + "#" + hash
    if (!url.startsWith("http://") && !url.startsWith("https://")) continue
    let publishedAt = null
    const stamp = String((row && row.WBDATE_STR) || "").trim()
    const found = stamp.match(/^(\\d{4})-(\\d{2})-(\\d{2})(?:[ T](\\d{2}):(\\d{2})(?::(\\d{2}))?)?/)
    if (found) publishedAt = found[1] + "-" + found[2] + "-" + found[3] + "T" + (found[4] || "00") + ":" + (found[5] || "00") + ":" + (found[6] || "00")
    items.push({ title, url, publishedAt })
    if (items.length >= 40) break
  }
  if (!items.length) return null
  return { title: (document.title || "").slice(0, 120), url: location.href, items }
})()`

export const PAGE_LINKS = `(() => {
  const skip = new Set(["首页","登录","注册","home","login","sign in","sign out","logout","退出","更多","下一页","上一页","前一页","点击前往","查看更多","查看详情","进入校园综合服务门户","教务管理系统"])
  function clean(value) {
    return (value || "").replace(/\\s+/g, " ").trim()
  }
  function noticeItems() {
    const rows = document.querySelectorAll("li[resource_id].contents-details-list-item, li[name='pim_title'][resource_id]")
    if (!rows.length) return []
    let act = ""
    const jq = window.jQuery
    if (jq && typeof jq._data === "function") {
      const events = jq._data(rows[0], "events")
      const handler = events && events.click && events.click[0] && events.click[0].handler
      const matched = String(handler || "").match(/act=([A-Za-z0-9_-]+)/)
      if (matched) act = matched[1]
    }
    const pim = (window.nup && window.nup.allPim) || {}
    const home = typeof homeUrl === "string" ? homeUrl : ""
    let page = location.href.split("#")[0]
    if (home) {
      try {
        const resolved = new URL(home, location.href)
        const onPortal = location.pathname === resolved.pathname || location.pathname.endsWith(resolved.pathname)
        if (!onPortal) page = resolved.href.split("#")[0]
      } catch (error) {}
    }
    const items = []
    const seen = new Set()
    for (const row of rows) {
      const titleEl = row.querySelector(".contents-item-title")
      if (!titleEl) continue
      const clone = titleEl.cloneNode(true)
      clone.querySelectorAll("span, i, a, button").forEach((node) => node.remove())
      const title = clean(clone.textContent)
      const id = row.getAttribute("resource_id") || ""
      if (title.length < 4 || title.length > 200 || !id || seen.has(id)) continue
      seen.add(id)
      const hash = act
        ? ["act=" + act, "contentid=" + (pim.contentid || ""), "ownerid=" + (pim.ownerid || ""), "typeid=" + (pim.typeid || ""), "website=" + (pim.website || ""), "rid=" + (pim.rid || ""), "pim_id=" + id].join("&")
        : "pim_id=" + id
      const url = page + "#" + hash
      if (!url.startsWith("http://") && !url.startsWith("https://")) continue
      items.push({ title, url })
      if (items.length >= 40) break
    }
    return items
  }
  const notices = noticeItems()
  if (notices.length) return { title: (document.title || "").slice(0, 120), url: location.href, items: notices }
  const items = []
  const seen = new Set()
  for (const node of document.querySelectorAll("a[href]")) {
    const title = clean(node.innerText || node.getAttribute("title") || node.getAttribute("aria-label") || "")
    if (title.length < 4 || title.length > 200 || skip.has(title.toLowerCase())) continue
    let href = ""
    try { href = new URL(node.getAttribute("href") || "", location.href).href } catch (error) { continue }
    if (!href.startsWith("http://") && !href.startsWith("https://")) continue
    if (seen.has(href)) continue
    seen.add(href)
    items.push({ title, url: href })
    if (items.length >= 40) break
  }
  return { title: (document.title || "").slice(0, 120), url: location.href, items }
})()`

export const PAGE_NOTICE = `(() => {
  const el = document.querySelector('.robot-mag-win.error')
  if (!el) return ''
  return (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 40)
})()`

export const NOTICE_BODY = `(() => {
  if (document.querySelector('input[type="password"]')) return ""
  function clean(value) {
    return (value || "").replace(/\\s+/g, " ").trim()
  }
  function textOf(el) {
    const clone = el.cloneNode(true)
    clone.querySelectorAll("script, style, noscript, iframe, nav, header, footer").forEach((node) => node.remove())
    return clean(clone.innerText || clone.textContent)
  }
  function chrome(text) {
    if (text.includes("首页") && (text.includes("办事大厅") || text.includes("待办中心"))) return true
    return text.includes("您可以拖动模块") || (text.includes("全部信息") && text.includes("收起"))
  }
  function usable(text) {
    if (text.length < 20 || chrome(text)) return false
    return !(text.length < 80 && /\\d{4}-\\d{2}-\\d{2}/.test(text) && !/[。！？]/.test(text))
  }
  const list = [...document.querySelectorAll("li[resource_id].contents-details-list-item, li[name='pim_title'][resource_id]")].filter((node) => {
    const style = getComputedStyle(node)
    return style.display !== "none" && style.visibility !== "hidden"
  })
  const selectors = [".text-details-content", ".contents-details-box", ".pim-content", ".notice-detail", "article", ".detail-content"]
  for (const selector of selectors) {
    const el = document.querySelector(selector)
    if (!el) continue
    const text = textOf(el)
    if (usable(text)) return text.slice(0, 800)
  }
  if (list.length) return ""
  let best = ""
  for (const node of document.querySelectorAll("div, section, article, main")) {
    const text = textOf(node)
    if (!usable(text) || text.length > 8000) continue
    if (text.length > best.length) best = text
  }
  return best ? best.slice(0, 800) : ""
})()`

export function usableNotice(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/\s+/g, ' ').trim()
  if (!text || text.length > 30 || /[A-Za-z0-9@]/.test(text)) return null
  return text
}

export function loginScript(action: 'user' | 'password' | 'submit', value = ''): string {
  const step = JSON.stringify(action)
  const payload = JSON.stringify(value)
  return `(() => {
    const password = document.querySelector('input[type="password"]')
    if (!password) return false
    const skip = new Set(['hidden', 'password', 'submit', 'button', 'checkbox', 'radio', 'image', 'file'])
    function visible(el) {
      const style = getComputedStyle(el)
      return style.display !== 'none' && style.visibility !== 'hidden'
    }
    function texts(root) {
      return [...root.querySelectorAll('input')].filter((el) => {
        const type = (el.getAttribute('type') || 'text').toLowerCase()
        if (skip.has(type)) return false
        return visible(el)
      })
    }
    let node = password.parentElement
    let fields = []
    while (node) {
      fields = texts(node)
      if (fields.length === 1 || fields.length > 4) break
      node = node.parentElement
    }
    if (!node || fields.length !== 1) return false
    if (${step} === 'submit') {
      const button = node.querySelector('button[type="submit"], input[type="submit"], button, a.login-btn')
      if (button) { button.click(); return true }
      const labeled = [...node.querySelectorAll('a, button, [role="button"]')].find((el) => ((el.innerText || el.textContent || '').replace(/\\s+/g, '')) === '登录')
      if (labeled) { labeled.click(); return true }
      const form = password.closest('form')
      if (form && typeof form.requestSubmit === 'function') { form.requestSubmit(); return true }
      return false
    }
    const target = ${step} === 'user' ? fields[0] : password
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')
    const next = ${payload}
    if (descriptor && descriptor.set) descriptor.set.call(target, next)
    else target.value = next
    target.dispatchEvent(new Event('input', { bubbles: true }))
    target.dispatchEvent(new Event('change', { bubbles: true }))
    return target.value.length > 0 && target.value === next
  })()`
}
