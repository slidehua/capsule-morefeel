# 缓释胶囊 · A Capsule for Your Thoughts

写下心事，卷起纸条，封入胶囊，再把它投入水中。纸条和墨迹完全消散后，画面出现一句莫非定律的歌词，下方显示歌名。本次页面记录上一句的序号，同一次打开页面时，连续两轮会抽到不同的歌词。

## 本地运行

使用 Node.js 20.19 或更高版本。在项目目录运行：

```sh
npm install
npm run dev
npm run build
npm run preview
```

`dev` 启动开发预览。`build` 类型检查后输出静态文件到 `dist/`。`preview` 通过本地 HTTP 服务打开构建结果。推荐用支持 WebGL 2 的浏览器。

## 体验操作

在纸上输入内容。拖动纸条右缘向左卷起，再拖动纸卷到透明外壳开口，拖动蓝色外壳将胶囊合拢。最后把胶囊拖到水面上方松手。每个动作也可以通过页面上的按钮完成。纸张可写 160 个字符，最多展示九行。中文输入法确认候选词时，可以继续使用回车选词。键盘用户可在纸上按 Ctrl / ⌘ + Enter 开始卷纸。

## 自定义

| 要改的内容 | 位置 |
| --- | --- |
| 页面和三维物件配色 | `src/config.ts` 的 `colors`，局部材质高光和透射参数在各模型文件 |
| 引导文字 | `src/config.ts` 的 `copy` |
| 结尾歌词、歌名 | `src/lyrics.ts`，每项依次填写歌名与歌词 |
| 相机、纸条尺寸 | `src/config.ts` 的 `camera`、`paper` |
| 溶解总时长、各阶段时点 | `duration.dissolve` 以秒计，`dissolve` 内的值是总时长的比例 |
| 卷纸、装入、套合、辅助投递 | `src/config.ts` 的 `duration` |
| 流体分辨率、涡旋和消散速度 | `src/config.ts` 的 `fluid` |
| 标题、歌词字幅和字重 | `src/style.css` 中的 `h1`、`.lyric blockquote` |

当前使用 15 秒溶解时间。要降低流体开销，可先降低 `mobileResolution` 或 `desktopResolution`，再降低压力迭代次数。可调整 `vorticity` 控制旋卷，`dyeRetention` 控制色雾停留，`dyeGain` 控制墨色浓度。帧率较低时会降低像素比和模拟网格精度。缺少浮点渲染目标的浏览器使用较轻的程序化 GLSL 流体路径。

页面自带 Noto Serif SC 字形子集，用于标题、引导和结尾歌词。超出子集的字符会使用系统宋体。字体授权文本位于 `public/fonts/OFL.txt`。纸上的输入使用设备提供的中文手写字体。

### 背景音乐和同步

放入有权使用的音频文件，例如 `public/audio/capsule.mp3`，把 `src/config.ts` 中的 `audio.musicPath` 设成 `'audio/capsule.mp3'`。音量、背景音乐开关与全局静音在右上角。背景音乐由访客主动开启，环境音由 Web Audio 合成。

在 `audio.cues` 里填写从歌曲开始计算的秒数，例如 `{ swell: 36.4 }`。在 `src/scene.ts` 中用 `this.audio.onMusicCue((name, time) => { … })` 订阅标记，可把相机或溶解参数联动到音乐。`this.audio.musicTime` 提供当前播放位置。默认的 15 秒溶解流程可独立于歌曲运行。

## 实现结构

| 文件 | 职责 |
| --- | --- |
| `main.tsx`、`style.css` | 单页界面、中文输入法、歌词、声音设置和响应式排版 |
| `scene.ts`、`camera.ts`、`interaction.ts` | 场景编排、镜头、指针捕获和七个阶段的约束 |
| `paper.ts`、`paperRolling.ts` | 纸纤维、动态文字纹理、笔画采样、带厚度的网格卷曲 |
| `capsule.ts`、`waterContainer.ts`、`materials.ts` | 中空外壳、接缝、透射玻璃、水面、柔和布光和接触阴影 |
| `waterPhysics.ts`、`dissolveAnimation.ts` | 入水动力学、水花和气泡、纸卷舒展、外壳侵蚀与纸纤维 |
| `fluidSimulation.ts` | GPU 速度和浓度场、平流、旋度、压力投影与半透明流体合成 |
| `audio.ts` | 用户手势解锁 Web Audio、环境音、歌曲和节拍标记 |

所有输入及笔画数据都在当前页面内存中处理。卷纸时清空输入框，溶解结束后清空动态字纹、笔画采样和流体纹理。离开页面会释放运行资源。应用无账号、数据库、分析脚本和文本上传。

## 静态发布

- **GitHub Pages** 已包含 `.github/workflows/pages.yml`。将仓库的 Pages 发布来源设为 GitHub Actions 后，向 `main` 分支推送或手动启动该工作流即可构建并发布。项目使用相对资源路径，仓库子路径可直接托管。
- **Cloudflare Pages** 使用 `npm run build` 作为构建命令，使用 `dist` 作为输出目录。也可以直接上传构建后的目录。

字体来源和授权可在项目包内查阅。相关文档见 [Noto Serif SC](https://fonts.google.com/specimen/Noto+Serif+SC) 和 [Vite 静态网站部署](https://vite.dev/guide/static-deploy.html)。
