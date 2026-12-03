# 灯火宣传片与产品截图

[观看 2 分 39 秒宣传片](https://github.com/Legender134/denghuo/releases/download/v0.7.0/denghuo-introduction-0.7.0.mp4) · [下载制作源码与素材](https://github.com/Legender134/denghuo/releases/download/v0.7.0/denghuo-film-source-0.7.0.zip)

[![灯火：照见秘密，留住冒险](images/film-poster.jpg)](https://github.com/Legender134/denghuo/releases/download/v0.7.0/denghuo-introduction-0.7.0.mp4)

## 这支片子讲什么

一面墙、一瓶未知药剂、一次想留住的冒险。灯火把游戏没有直接告诉你的信息放在手边，也把查看秘密的选择留给你。

- **隐藏内容**：主动揭示隐藏门、陷阱、容器内容与装备信息；也能只揭示背包中的一件物品。切换本局已生成、仍保存的楼层与支线，查看留下的地图。
- **中文图鉴**：搜“血瓶”找治疗药剂，用“怎么逃跑”找相关物品，展开怪物能力、数值、掉落与出现条件。
- **存档历史**：给重要节点命名、固定。退出游戏后从第 13 层恢复到第 11 层，再演示撤回到恢复前的第 13 层。

成片为 1920 × 1080、30 帧/秒，时长 159 秒，包含配乐与原创音效，无配音。三维地牢、药瓶、楼层、图鉴星群、存档节点和提灯粒子由代码制作；实际操作使用已安装的灯火 0.7.0 录屏。

## 画面与素材

片中三维镜头标注“机制示意”，用于解释功能；产品操作镜头标注“演示存档”，使用独立构造的测试存档。录屏作裁切、剪辑与变速，没有重新绘制产品界面或改写截图内数值。隐藏信息来自保存的进度，不表示实时读取游戏内存或预测尚未生成的楼层。显示容器内容不等于已经取得物品。

README 的界面截图仍使用独立演示存档，现展示重构后的网页面板实机画面和原生随行窗口的「本局」页。装备比较图中的长剑 +2 与单手剑 +1 均标为手填试算，数值适用于图中的角色与输入。采集记录和恢复前后文件哈希保留在本地验证证据中。

配乐为 **《千年之后（氛围版）》— 和乐府**，采用本片制作人提供的音频文件。歌曲权利独立于本项目的 GPL 许可，原始歌曲不单独随制作包分发。转场和操作音效由脚本合成。游戏像素素材来自《破碎的像素地牢》，来源与裁切位置记录在素材清单中，版权说明见 [第三方声明](../THIRD_PARTY_NOTICES.md)。

## 从代码生成

下载并解压制作包，在其中的 `tools/promo` 目录执行。需要 Node.js 20+、Python 3.10+、NumPy、FFmpeg（含 FFprobe）和中文字体；这些依赖仅用于制作宣传片，使用灯火不需要安装。

```powershell
npm ci --ignore-scripts
npx playwright install chromium
python -m pip install numpy
node render.cjs --assets assets --output rendered
python sound_design.py --video rendered/denghuo-visual-master.mp4 --music "C:/path/to/music.mp3" --output rendered/denghuo-introduction.mp4
```

也可通过 `--browser` 指定已安装的 Edge / Chromium，跳过下载 Chromium；`--ffmpeg`、`--ffprobe` 可指定工具完整路径。渲染器默认使用 Microsoft YaHei；其他系统用 `--font "Noto Sans CJK SC"` 等参数指定已安装的中文字体名称。字体不随包分发。

音乐需单独提供。不传 `--music` 会输出只有原创音效的版本。原发布音频 SHA-256 为 `1fb2ae6359883c34af67dbe723b41240d145aeddfef883b0b17e90007ce05714`。

输出路径必须尚不存在。渲染前校验录屏与像素素材哈希，输出包含母版、成片、原创音效和渲染记录。`--from` / `--to` 可渲染短片段作检查，最终混音接受完整 159 秒母版。不同显卡、浏览器与字体可能产生细微画面差异。

制作包含固定版本依赖清单、三维与字幕代码、混音脚本、十段实际操作录屏、像素素材及其来源清单。宣传片与制作包发布在 GitHub Releases；共享更新服务器只保存最新安装包和必要版本信息。
