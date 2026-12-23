# 随项目附带的 Ghostscript 运行库（Windows x64）

- 来源：本机 GIMP 3.2.4 安装目录 `bin\` 中自带的 `libgs-10.dll` 及其同目录依赖 DLL。
- 用途：`tools/artwork_preview.py` 通过 `ctypes` 无界面加载本目录的 `libgs-10.dll`，把 PDF 兼容的 `.ai` 与 `.eps` 栅格化为缩略图；不依赖 GIMP 安装路径，不使用符号链接/目录联接，也不启动任何 GUI。
- 目录内容：`libgs-10.dll` + 25 个运行依赖（约 35 MB）。仅支持 Windows x64（与打包目标一致）。
- 打包：`package.json` 的 `build.extraResources` 会把 `tools/ghostscript` 原样复制到安装包的 `resources/tools/ghostscript`；离线渲染不需要系统安装 Ghostscript。
- PSD/PSB 不使用此目录：优先由 `LRC_PYTHON` 环境里的 Pillow 读取合并图，失败时再尝试本机 ImageMagick。
- 许可提示：Ghostscript 为 Artifex 的 AGPL 组件，相关权利归其作者所有；如需公开分发安装包，请按 AGPL 要求附带许可证与对应源码获取方式。
