import { afterEach, describe, expect, it } from 'vitest'

import {
  LOGIN_KIND,
  MONTH_NOTICES,
  NOTICE_BODY,
  PAGE_LINKS,
  PAGE_NOTICE,
  loginScript,
  noticeClickScript,
  noticeDetailScript,
  noticeFetchScript,
  noticeHashScript,
  noticeJsonText,
  noticeOnSource,
  platformPimFollowUp,
  noticePageStateScript,
  samePortal,
  portalEntry,
  sameSiteSection,
  stayedOn,
  usableNotice,
} from '../../../main/school-form'

function run(script: string): unknown {
  return window.eval(script)
}

function schoolForm(): void {
  document.body.innerHTML = `
    <form id="loginForm">
      <input type="text" placeholder="请输入学工号" />
      <input id="password-input" type="password" placeholder="请输入密码" />
      <a class="login-btn">登录</a>
    </form>
    <div class="robot-mag-win">请登录后与我交流</div>
  `
}

describe('学校登录表单', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('认出账号密码和登录链接，并把输入交给页面', () => {
    schoolForm()
    const username = document.querySelector('input[type="text"]') as HTMLInputElement
    const password = document.querySelector('#password-input') as HTMLInputElement
    const seen: string[] = []
    username.addEventListener('input', () => seen.push(username.value))
    password.addEventListener('input', () => seen.push(password.value))
    let clicked = false
    document.querySelector('.login-btn')?.addEventListener('click', () => {
      clicked = true
    })

    expect(run(LOGIN_KIND)).toBe('password')
    expect(run(loginScript('user', 'student'))).toBe(true)
    expect(run(loginScript('password', 'secret-value'))).toBe(true)
    expect(seen).toEqual(['student', 'secret-value'])
    expect(run(loginScript('submit'))).toBe(true)
    expect(clicked).toBe(true)
    expect(run(loginScript('user', ''))).toBe(false)
  })

  it('密码框还没准备好时先等，不把登录页当成通知', () => {
    document.body.innerHTML = '<input id="password-input" placeholder="请输入密码" /><input type="text" />'
    expect(run(LOGIN_KIND)).toBe('pending')
  })

  it('验证码还在页面上时不提交', () => {
    document.body.innerHTML = `
      <form>
        <input type="text" placeholder="请输入学工号" />
        <input type="password" />
        <input type="text" placeholder="请输入验证码" name="code" />
        <a class="login-btn">登录</a>
      </form>
    `
    expect(run(LOGIN_KIND)).toBe('captcha')
  })

  it('藏起来的验证码不挡住账号密码', () => {
    document.body.innerHTML = `
      <form>
        <input type="text" placeholder="请输入学工号" />
        <input type="password" />
        <input type="text" placeholder="请输入验证码" style="display: none" />
        <a class="login-btn">登录</a>
      </form>
    `
    expect(run(LOGIN_KIND)).toBe('password')
  })

  it('登录页上的门户入口要继续打开，其他链接不当成通知', () => {
    const items = [
      { title: '进入校园综合服务门户', url: 'https://school.example/portal' },
      { title: '教务管理系统', url: 'https://school.example/edu' },
    ]
    expect(portalEntry('统一身份认证', items)).toBe('https://school.example/portal')
    expect(portalEntry('通知公告', items)).toBeNull()
  })

  it('首页没有标题时，沿用同一网站自己标出的通知页', () => {
    const home = 'https://school.example/portal/'
    const notice = 'https://school.example/view?m=pim'
    expect(sameSiteSection(['https://other.example/view?m=pim', home, notice], home)).toBe(notice)
    expect(sameSiteSection(['https://school.example/help'], home)).toBeNull()
    expect(sameSiteSection('nope', home)).toBeNull()
  })

  it('登录跳走后还要回到原来的通知页', () => {
    const notice = 'https://school.example/portal/index.html#act=sems-demo_9&typeid=all'
    expect(stayedOn('https://school.example/portal/index.html', notice)).toBe(false)
    expect(stayedOn('https://school.example/portal/index.html#act=sems-demo_9&typeid=all', notice)).toBe(true)
    expect(stayedOn('https://login.example/cas', notice)).toBe(false)
    expect(stayedOn('https://school.example/portal/index.html?m=pim', 'https://school.example/portal/index.html?m=pim')).toBe(true)
  })

  it('打开一条通知时，列表页不算已经停在这条内容上', () => {
    const notice = 'https://school.example/portal/index.html#act=sems-demo_detail&pim_id=1002'
    expect(stayedOn('https://school.example/portal/index.html#act=sems-demo_list&pim_id=1002', notice)).toBe(false)
    expect(stayedOn('https://school.example/portal/index.html#act=sems-demo_detail', notice)).toBe(false)
    expect(stayedOn(notice, notice)).toBe(true)
  })

  it('通知原文沿用刷新时打开的那一页，不改到页面自己写出的另一个地址', () => {
    expect(
      noticeOnSource(
        'https://campus.example/portal/index.html#act=sems-demo_detail&pim_id=1002',
        'https://vpn.example/prefix/portal/index.html#act=sems-demo_list',
      ),
    ).toBe('https://vpn.example/prefix/portal/index.html#act=sems-demo_detail&pim_id=1002')
    expect(noticeOnSource('https://campus.example/other', 'https://vpn.example/prefix/portal/index.html')).toBe('https://campus.example/other')
    expect(samePortal('https://vpn.example/prefix/portal/index.html#pim_id=1002', 'https://vpn.example/prefix/portal/index.html#act=list')).toBe(true)
  })

  it('按页面自己的接口读取最近一个月', () => {
    document.body.innerHTML = '<li class="contents-details-list-item" resource_id="1"></li>'
    const page = window as Window & {
      contextpath?: string
      homeUrl?: string
      nup?: unknown
      jQuery?: unknown
      Util?: { ajax: (options: { param: { pageSize: number; START_TIME: string; END_TIME: string }; success: (body: unknown) => void }) => void }
    }
    page.contextpath = 'https://school.example/gateway'
    page.homeUrl = 'https://school.example/portal/index.html'
    page.nup = { allPim: { typeid: 'all', contentid: '', ownerid: '', website: '0', rid: 'all' } }
    page.jQuery = { _data: () => ({ click: [{ handler() { return 'act=sems-demo_9' } }] }) }
    page.Util = {
      ajax(options) {
        expect(options.param.pageSize).toBe(40)
        expect(options.param.START_TIME < options.param.END_TIME).toBe(true)
        options.success({
          code: 200,
          data: {
            list: [
              { PIM_TITLE: '研究生奖学金公示', RESOURCE_ID: '1002', WBDATE_STR: '2026-12-01 09:00:00' },
              { PIM_TITLE: '  ', RESOURCE_ID: '9', WBDATE_STR: '' },
            ],
          },
        })
      },
    }
    const read = run(MONTH_NOTICES) as { items: { title: string; url: string; publishedAt: string }[] }
    expect(read.items).toEqual([
      {
        title: '研究生奖学金公示',
        url: 'https://school.example/portal/index.html#act=sems-demo_9&contentid=&ownerid=&typeid=all&website=0&rid=all&pim_id=1002',
        publishedAt: '2026-12-01T09:00:00',
      },
    ])
    delete page.contextpath
    delete page.homeUrl
    delete page.nup
    delete page.jQuery
    delete page.Util
  })

  it('通知列表不是链接时，按页面自己的打开方式记下标题', () => {
    document.body.innerHTML = `
      <ul>
        <li class="contents-details-list-item" name="pim_title" resource_id="1001">
          <h3 class="contents-item-title"><span class="top-tag">推荐</span>关于期末安排的通知</h3>
        </li>
        <li class="contents-details-list-item" name="pim_title" resource_id="1002">
          <h3 class="contents-item-title">奖学金名单公示</h3>
        </li>
      </ul>
      <a href="https://school.example/home">首页</a>
    `
    const page = window as Window & { homeUrl?: string; nup?: unknown; jQuery?: unknown }
    page.homeUrl = 'https://school.example/portal/index.html'
    page.nup = { allPim: { contentid: '', ownerid: '', typeid: 'all', website: '0', rid: 'all' } }
    page.jQuery = {
      _data: () => ({ click: [{ handler() { return 'act=sems-demo_9' } }] }),
    }
    const read = run(PAGE_LINKS) as { items: { title: string; url: string }[] }
    expect(read.items.map((item) => item.title)).toEqual(['关于期末安排的通知', '奖学金名单公示'])
    expect(read.items[0]?.url).toBe(
      'https://school.example/portal/index.html#act=sems-demo_9&contentid=&ownerid=&typeid=all&website=0&rid=all&pim_id=1001',
    )
    expect(read.items[1]?.url).toContain('pim_id=1002')
    delete page.homeUrl
    delete page.nup
    delete page.jQuery
  })

  it('只读取页面上的错误提示', () => {
    schoolForm()
    expect(run(PAGE_NOTICE)).toBe('')
    const tip = document.querySelector('.robot-mag-win')
    tip?.classList.add('error')
    if (tip) tip.textContent = '密码不能为空'
    expect(usableNotice(run(PAGE_NOTICE))).toBe('密码不能为空')
    expect(usableNotice('账号 20260001 已锁定')).toBeNull()
    expect(usableNotice('')).toBeNull()
  })

  it('列表还在时能按通知编号打开这一条', () => {
    document.body.innerHTML = '<li class="contents-details-list-item" resource_id="1002"></li>'
    const page = window as Window & { homeUrl?: string; nup?: unknown; jQuery?: unknown }
    page.homeUrl = 'https://campus.example/portal/index.html'
    page.nup = { allPim: { typeid: 'all', contentid: '', ownerid: '', website: '0', rid: 'all' } }
    page.jQuery = { _data: () => ({ click: [{ handler() { return 'act=sems-demo_detail' } }] }) }
    expect(run(noticeDetailScript('1002'))).toBe(
      'https://campus.example/portal/index.html#act=sems-demo_detail&contentid=&ownerid=&typeid=all&website=0&rid=all&pim_id=1002',
    )
    let clicked = ''
    document.querySelector('li')?.addEventListener('click', () => {
      clicked = '1002'
    })
    expect(run(noticePageStateScript('1002'))).toBe('list')
    expect(run(noticeClickScript('1002'))).toBe(true)
    expect(clicked).toBe('1002')
    window.location.hash = '#act=sems-demo_detail&pim_id=1002'
    expect(run(noticePageStateScript('1002'))).toBe('list')
    document.body.innerHTML = ''
    expect(run(noticePageStateScript('1002'))).toBe('detail')
    expect(run(noticeHashScript('#act=sems-demo_detail&pim_id=1002'))).toBe('#act=sems-demo_detail&pim_id=1002')
    window.location.hash = ''
    delete page.homeUrl
    delete page.nup
    delete page.jQuery
  })

  it('通知详情页读出正文，列表页不把标题当成正文', () => {
    document.body.innerHTML = '<li class="contents-details-list-item" resource_id="1002"><span class="contents-item-title">奖学金公示</span></li>'
    window.location.hash = ''
    expect(run(NOTICE_BODY)).toBe('')
    window.location.hash = '#act=sems-demo_detail&pim_id=1002'
    expect(run(NOTICE_BODY)).toBe('')
    document.body.innerHTML = '<div class="text-details-content">本次公示列出拟获奖研究生名单，公示期为五个工作日。</div>'
    window.location.hash = '#act=sems-demo_detail&pim_id=1002'
    expect(run(NOTICE_BODY)).toBe('本次公示列出拟获奖研究生名单，公示期为五个工作日。')
    document.body.innerHTML = '<div class="text-details-content">教务部（研究生院） 教学信息 2026-12-21 15:55:02</div>'
    expect(run(NOTICE_BODY)).toBe('')
    document.body.innerHTML = '<input type="password" /><div class="text-details-content">本次公示列出拟获奖研究生名单，公示期为五个工作日。</div>'
    expect(run(NOTICE_BODY)).toBe('')
    document.body.innerHTML = `
      <div>首页 校内信息 办事大厅 待办中心 资讯详情</div>
      <div class="detail-panel">本次公示列出拟获奖研究生名单，公示期为五个工作日。请获奖同学核对自己的信息。</div>
    `
    window.location.hash = '#act=sems-demo_detail&pim_id=1002'
    expect(run(NOTICE_BODY)).toBe('本次公示列出拟获奖研究生名单，公示期为五个工作日。请获奖同学核对自己的信息。')
    window.location.hash = ''
  })

  it('详情接口里的通知正文可以摘出来，列表标题不能当成正文', () => {
    const page = window as Window & { contextpath?: string; nup?: unknown; Util?: unknown; uploadfiles_path?: string }
    page.contextpath = '/portal'
    page.uploadfiles_path = '/files'
    page.nup = { allPim: { typeid: 'all', website: '0' } }
    page.Util = {
      ajax: (options: { url: string; success: (result: unknown) => void }) => {
        if (options.url.includes('getPlatformPimDetail')) {
          options.success({
            code: 200,
            data: {
              CATEGORY_TYPE_ID: '1',
              PIM_CONTENT: '<p>本次公示列出拟获奖研究生名单，公示期为五个工作日。</p>',
            },
          })
          return
        }
        options.success({ code: 200, data: { list: [] } })
      },
    }
    expect(run(noticeFetchScript('1002'))).toBe(JSON.stringify({ text: '本次公示列出拟获奖研究生名单，公示期为五个工作日。' }))
    page.Util = {
      ajax: (options: { url: string; success: (result: unknown) => void }) => {
        options.success({
          code: 200,
          data: {
            CATEGORY_TYPE_ID: '2',
            PIM_CONTENT: 'uploadfiles/pim/notice.pdf',
            CONTENT_URL: 'uploadfiles/pim/notice.json',
          },
        })
      },
    }
    expect(run(noticeFetchScript('1002'))).toBe(JSON.stringify({ pdfUrl: 'http://localhost:3000/filesuploadfiles/pim/notice.pdf' }))
    page.Util = {
      ajax: (options: { url: string; success: (result: unknown) => void }) => {
        options.success({
          code: 200,
          data: {
            CATEGORY_TYPE_ID: '1',
            CONTENT_URL: 'uploadfiles/pim/notice.json',
            BELONG_UNIT_NAME: '研究生院办公室 学校通知公告 2026-12-01 09:00:00',
          },
        })
      },
    }
    expect(run(noticeFetchScript('1002'))).toBe(JSON.stringify({ jsonUrl: 'http://localhost:3000/files/uploadfiles/pim/notice.json' }))
    page.Util = {
      ajax: (options: { url: string; success: (result: unknown) => void }) => {
        options.success({
          code: 200,
          data: {
            CATEGORY_TYPE_ID: '1',
            PIM_CONTENT: '教务部（研究生院） 教学信息 2026-12-21 15:55:02',
            CONTENT_URL: 'uploadfiles/pim/notice.json',
          },
        })
      },
    }
    expect(run(noticeFetchScript('1002'))).toBe(JSON.stringify({ jsonUrl: 'http://localhost:3000/files/uploadfiles/pim/notice.json' }))
    expect(noticeJsonText('jsonp_notice({"result":"<p>本次公示列出拟获奖研究生名单，公示期为五个工作日。</p>"})')).toBe(
      '本次公示列出拟获奖研究生名单，公示期为五个工作日。',
    )
    delete page.contextpath
    delete page.nup
    delete page.Util
    delete page.uploadfiles_path
  })

  it('详情接口正文会优先走 json 附件，元数据行不能当成正文', () => {
    const page = 'http://localhost:3000/portal/index.html'
    const upload = '/files'
    expect(
      platformPimFollowUp(
        { CATEGORY_TYPE_ID: '1', PIM_CONTENT: '<p>本次公示列出拟获奖研究生名单，公示期为五个工作日。</p>' },
        page,
        upload,
      ),
    ).toEqual({ text: '本次公示列出拟获奖研究生名单，公示期为五个工作日。' })
    expect(
      platformPimFollowUp(
        {
          CATEGORY_TYPE_ID: '1',
          PIM_CONTENT: '教务部（研究生院） 教学信息 2026-12-21 15:55:02',
          CONTENT_URL: 'uploadfiles/pim/notice.json',
        },
        page,
        upload,
      ),
    ).toEqual({ jsonUrl: 'http://localhost:3000/files/uploadfiles/pim/notice.json' })
  })
})
