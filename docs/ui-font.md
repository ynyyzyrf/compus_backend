# 界面字体说明

界面采用 Noto Sans TC Variable，实际字体字节随 `miniprogram/styles/fonts.wxss` 的 `@font-face` 内嵌加载，不依赖网络或新增域名；图标仍使用各自的专用字体。

- 来源：[Noto 官方 CJK TC 可变字体](https://github.com/notofonts/noto-cjk/blob/main/Sans/Variable/TTF/NotoSansCJKtc-VF.ttf)。使用 TC 字形的完整 CJK 源，覆盖本项目现有简体及繁体界面字位。
- 子集包含当前界面汉字、ASCII、常用聊天字、部分姓氏和标点，共 756 个字符；保留 `wght` 400–700 可变字重。未包含的生僻字、表情符号及新输入字符按全局字体栈回退系统字体。
- 字体 WOFF2 为 173,596 字节；内嵌 WXSS 为 231,717 字节，不再额外打包重复字体文件。完整源字体及维护工具不入代码包。
- 原生客户端不支持 WOFF2 或可变字重时，仍可使用系统字体正常阅读和输入；未将浏览器检查当作真机兼容性证明。
- 授权为 SIL OFL 1.1，完整许可附于 `miniprogram/styles/fonts-license.txt`。

字体子集使用 FontTools 生成，删除与横排界面无关的跨地区替换及 hinting，保留基础字形、Latin 连字与字距。界面出现新文案时需重新核对字体字符覆盖，不可把 CSS 中的字体名当作实际加载证明。
