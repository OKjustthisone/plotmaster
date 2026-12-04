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

## 图表、映射与配色

- **每个图表标签页独立保存数据源。** 新建图表会沿用当前数据；之后重新选择文件、拖拽导入或切换检测文件夹中的文件时，只会更新当前图表，之前图表的 Workbook、Sheet 和映射不会被清空。
- **Column Mapping 顶部提供映射模板。** 输入名称后点击 “Save Mapping”，会记录 X/Y/Y2 列、分组/次级分组、气泡大小/热图数值列、筛选条件和分组勾选状态；选择模板即可自动填入当前数据中存在的列。
- **Enable Manual Style 与黑色色块。** 勾选后，调色板自动隐藏最前面的黑色（#000000），避免自动配色使用黑色；取消勾选后恢复。
- **空白样本按缺失值处理，不当作 0。** Excel/CSV 中的空白单元格或只含空格的单元格会保存为缺失值：不参与均值、误差线、箱线图、小提琴图、直方图、气泡大小、热图聚合或饼图求和，也不计入样本量 N。折线/面积图默认跳过空白点、把前后有效点直接连起来（不会在 y=0 处画点）；如果希望缺失点处断开曲线，可取消勾选图表右上角（以及 Style Settings 中）的 “Connect Blank Gaps（空白点连线）”。散点图和柱状图直接不画该点/柱。真正的数值 0 仍然正常绘制。
- **个体曲线按动物 ID 跟踪。** 勾选 “Individual Curves” 后，每条曲线会按 `Animal ID` / `Subject ID` / `Sample ID` 等标识跟踪同一只动物，而不是按每个 X 分组里的行号硬对齐。某只动物最后一条有效数据在 D15 时，曲线就停在 D15，不会借用其他动物在 D18/D22 的 0 或数值继续画。
- **项目保存（.pm）。** “Save Project (.pm)” 会覆盖当前打开的项目文件；第一次保存时会询问保存位置，之后 `Ctrl+S` 直接写回同一个文件。“Save As (.pm)” 总是询问新位置并切换到新文件（`Ctrl+Shift+S`）。通过文件选择器或拖拽打开的 `.pm` 会保留文件句柄，因此可以直接修改后覆盖保存；若浏览器不支持 File System Access 写文件，则退化为下载一份新的 `.pm`。

## 常见问题

- **提示找不到 Node.js**：安装 [Node.js LTS](https://nodejs.org/) 后重试。
- **端口 51888 被占用**：关闭占用该端口的程序。不要随意修改端口，因为端口变了就是新的 origin，会丢失已保存的文件夹授权和 IndexedDB 数据。
- **仍然每次询问**：确认窗口地址是 `http://127.0.0.1:51888/`，而不是 `file:///...`；并在弹窗里选择“每次访问时允许”，而不是“仅本次允许”。
- **Chrome 提示文件夹包含系统文件**：不要直接选择顶层的 Downloads / Documents / Desktop，选择它们的子文件夹，或使用界面里的 “Use folder snapshot”。

## 开发与测试

```powershell
node server.js
node --test tests/plot-parameter-contract.test.js tests/data-source-watch.test.js tests/local-server.test.js tests/chart-isolation-mapping-template.test.js tests/missing-data-policy.test.js tests/project-save.test.js
```

`server.js` 只监听 `127.0.0.1`，只提供应用需要的静态文件，并在最后一个 Plotmaster 窗口关闭 5 分钟后自动退出。
