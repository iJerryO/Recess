// VS Code / WorkBuddy 这类 Electron 宿主会把 ELECTRON_RUN_AS_NODE 设成 1，
// 从它们的终端里启动本应用时，electron.exe 会退化成纯 Node，require('electron') 拿不到 API。
if (process.env.ELECTRON_RUN_AS_NODE === '1') {
  console.error(
    '[暗格] 检测到 ELECTRON_RUN_AS_NODE=1，Electron 被当成 Node 执行了。\n' +
      '请先清除该环境变量再启动：\n' +
      '  PowerShell:  Remove-Item Env:\\ELECTRON_RUN_AS_NODE\n' +
      '  CMD:         set ELECTRON_RUN_AS_NODE=\n' +
      '  当前会话:    unset ELECTRON_RUN_AS_NODE\n'
  )
  process.exit(1)
}

const { app, BrowserWindow, ipcMain, dialog, Menu, session, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const http = require('http')

const IS_DEV = process.argv.includes('--dev')
const SHOT_PATH = (() => {
  const i = process.argv.indexOf('--shot')
  return i >= 0 ? process.argv[i + 1] : ''
})()
const DEV_URL = 'http://localhost:5173'
const H5_ROOT = path.join(__dirname, '..', 'dist', 'build', 'h5')

/**
 * 固定端口。origin（协议 + 主机 + 端口）参与 localStorage / IndexedDB 的隔离，
 * 端口一变，页面就落在一个全新的存储分区里 —— 用户看到的是"库没了"。
 * 这里绝不能改回 listen(0)。
 */
const APP_PORT = 41900

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
}

let mainWindow = null
let staticServer = null

/**
 * 用本地静态服务而不是 file:// 加载：
 * file:// 不是 secure context，navigator.clipboard 会失效，而复制密码是这个工具的核心动作。
 */
function startStaticServer() {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(path.join(H5_ROOT, 'index.html'))) {
      reject(new Error('未找到 H5 构建产物，请先执行 npm run build:h5'))
      return
    }

    staticServer = http.createServer((req, res) => {
      let pathname = decodeURIComponent((req.url || '/').split('?')[0])
      if (pathname === '/' || !path.extname(pathname)) pathname = '/index.html'

      const filePath = path.join(H5_ROOT, pathname)
      if (!filePath.startsWith(H5_ROOT)) {
        res.writeHead(403)
        res.end('forbidden')
        return
      }

      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('not found')
          return
        }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        })
        res.end(data)
      })
    })

    // 端口被占用时不"自动换一个"：换端口 = 换 origin = 用户看到空库，
    // 等于把必然的失败变成偶发的数据丢失，更难排查。宁可启动失败并说清原因。
    staticServer.once('error', (e) => {
      reject(
        new Error(
          `本地端口 ${APP_PORT} 被占用（${e.code || e.message}）。\n` +
            '请关闭占用该端口的程序后重新启动，不要改用其他端口，否则历史数据将无法读取。'
        )
      )
    })
    staticServer.listen(APP_PORT, '127.0.0.1', () => {
      resolve(APP_PORT)
    })
  })
}

function stateFile() {
  return path.join(app.getPath('userData'), 'window-state.json')
}

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
    return {
      width: Number(s.width) || 480,
      height: Number(s.height) || 820,
    }
  } catch (e) {
    return { width: 480, height: 820 }
  }
}

function saveState(win) {
  try {
    const [width, height] = win.getSize()
    fs.writeFileSync(stateFile(), JSON.stringify({ width, height }), 'utf8')
  } catch (e) {
    // 忽略：窗口状态保存失败不影响使用
  }
}

async function createWindow() {
  const state = loadState()

  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    minWidth: 380,
    minHeight: 560,
    title: '暗格',
    backgroundColor: '#f4f6fa',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  })

  mainWindow.once('ready-to-show', () => mainWindow.show())
  mainWindow.on('resize', () => saveState(mainWindow))
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // 站内链接一律拦下，外部链接交给系统浏览器
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && !url.includes('127.0.0.1') && !url.includes('localhost')) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // 仅用于验证渲染是否正常：electron . --shot <路径>
  // 必须在 loadURL 之前注册：打包后走本地静态服务，页面可能在 loadURL 返回前就已加载完，
  // 注册晚了会永远等不到 did-finish-load。
  if (SHOT_PATH) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const img = await mainWindow.webContents.capturePage()
          fs.writeFileSync(SHOT_PATH, img.toPNG())
        } catch (e) {
          console.error('截图失败', e)
        }
        app.quit()
      }, 2500)
    })
  }

  if (IS_DEV) {
    await mainWindow.loadURL(DEV_URL)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    const port = await startStaticServer()
    await mainWindow.loadURL(`http://127.0.0.1:${port}/`)
  }
}

ipcMain.handle('save-text', async (event, filename, content) => {
  const win = BrowserWindow.getFocusedWindow() || mainWindow
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '保存加密备份',
    defaultPath: path.join(app.getPath('documents'), filename || 'recess-backup.json'),
    filters: [{ name: '密码库备份', extensions: ['json'] }],
  })
  if (canceled || !filePath) return { ok: false, canceled: true }
  try {
    fs.writeFileSync(filePath, content, 'utf8')
    return { ok: true, filePath }
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) }
  }
})

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null)
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
      callback(false)
    })

    try {
      await createWindow()
    } catch (e) {
      dialog.showErrorBox('启动失败', String(e && e.message ? e.message : e))
      app.quit()
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (staticServer) {
      staticServer.close()
      staticServer = null
    }
    if (process.platform !== 'darwin') app.quit()
  })
}
