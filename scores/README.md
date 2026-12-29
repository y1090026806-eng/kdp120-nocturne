# 同步曲库（scores/）

把你从电脑上下载或整理的琴谱文件直接放到这个文件夹里：

- **MusicXML**：`.mxl`（压缩格式）、`.musicxml`、`.xml`（推荐，左右手/调号/拍号/指法最完整）
- **MIDI**：`.mid`、`.midi`（导入后自动分左右手，也支持在网页内手动调整轨道）
- **本应用曲谱包**：`.json`（从网页「导入预览」或「本机上传曲库」导出的无损配置）

放好文件后，在项目根目录 PowerShell 运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -Message "添加新琴谱"
```

脚本会自动扫描本目录并生成 `scores/manifest.json`，推送到 GitHub Pages 后，iPad 打开网页即可在 **「曲库 → 同步曲库」** 中直接看到并离线缓存这些曲目。
