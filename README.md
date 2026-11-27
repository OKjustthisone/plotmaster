# Plotmaster 启动说明

## 推荐启动方式

双击 **Plotmaster.lnk**（或 `Plotmaster.vbs`）。启动器会：

1. 检查 `http://127.0.0.1:51888/` 是否已有 Plotmaster 服务；
2. 如果没有，就用 Node.js 隐藏启动 `server.js`；
3. 用 Chrome / Edge 的 `--app` 模式打开独立窗口。

请始终通过这个快捷方式启动。直接双击 `index.html` 会以 `file://` 打开，Chrome 不会记住文件夹授权，每次都会重新询问。

## 首次使用 / 从旧版升级

Chromium 只会在 HTTP(S) 源上记住 File System Access 的“每次访问时允许”，不会在 `file://` 页面上记住。因此从旧版切换到 localhost 后：

- 旧 origin 里保存的文件夹不会迁移，需要**重新添加一次**数据文件夹；
- 第一次添加后，关闭窗口再重新打开；
- 再点击一次文件夹，在弹窗中选择 **“每次访问时允许 / Allow on every visit”**；
- 之后再次启动应不再询问。

> Chrome 的三项授权弹窗通常要到**下一次访问**才会出现；第一次选择文件夹时只有普通的允许/取消。若弹窗里没有“每次访问时允许”，请确认 Chrome/Edge 版本不低于 122，并在 Chrome 的“网站设置 → 文件编辑”中清除该站点权限后重试。

如果之前把旧快捷方式固定到了任务栏，固定项不会自动更新。请先取消固定，再从 `Plotmaster.lnk` 重新固定。

## 常见问题

- **提示找不到 Node.js**：安装 [Node.js LTS](https://nodejs.org/) 后重试。
- **端口 51888 被占用**：关闭占用该端口的程序。不要随意修改端口，因为端口变了就是新的 origin，会丢失已保存的文件夹授权和 IndexedDB 数据。
- **仍然每次询问**：确认窗口地址是 `http://127.0.0.1:51888/`，而不是 `file:///...`；并在弹窗里选择“每次访问时允许”，而不是“仅本次允许”。
- **Chrome 提示文件夹包含系统文件**：不要直接选择顶层的 Downloads / Documents / Desktop，选择它们的子文件夹，或使用界面里的 “Use folder snapshot”。

## 开发与测试

```powershell
node server.js
node --test tests/plot-parameter-contract.test.js tests/data-source-watch.test.js tests/local-server.test.js
```

`server.js` 只监听 `127.0.0.1`，只提供应用需要的静态文件，并在最后一个 Plotmaster 窗口关闭 5 分钟后自动退出。
