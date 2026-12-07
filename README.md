# 栖居浙里 · OpenLivability

**面向来浙青年、跨城求职者与数字游民的「先选浙江 90 县，再进城 3D 聚光灯选房」开源空间智能决策平台。**

> 第五元素 · 杭州 AI × 数据创新赛（2026）参赛作品 · 赛道二「AI × 数据应用」

![栖居浙里 Cover](gallery-assets/cover.webp)

---

## 核心亮点

1. **第一级 · 浙江全域 11 市 90 区县山海高铁选城**
   - 串联浙江 **52 座高铁站、10 条高铁干线**，融合环境声级（dB）、地表水质、**898 处**森林公园、**350 家**三甲及综合医院、人均可支配收入与消费结余率，一键筛选最适合自己的宜居城市或旅居小城。
2. **第二级 · 苹果地图级 3D 街区 + 价格与电梯胶囊直显**
   - 覆盖全省 **1,633 个代表性居住小区**（杭州 **564 个**，含余杭未来科技城等热门社区，由 **229 套**杭州真实在租样本校准出 **71 档**细腻整租区间 `¥1,050 ~ ¥5,800/月`），地图直显月租与 **`🛗电梯 / 🪜步梯`** 徽章，支持预算滑块与**餐饮/商场双热力**切换。
3. **独创 1.8km–3.8km 智能弹性聚光灯 & 2km 真实店名切换**
   - 点击小区拉起 1.8km 立体聚光灯（郊区稀疏区域自动弹性扩至 3.8km），圈外城市暗场退隐；一键切换 **全部餐饮店 / 夜宵外卖带 / 咖啡茶饮 / 全部商场超市**，展示 2 公里内真实门店位置、品类与步行时长。
4. **地铁站点击亮线 + 西湖等地标与上班点多方式真实通勤对比**
   - 覆盖杭州（16 条线）、宁波（9 条线）、温州（2 条线）完整地铁网，点地铁站即亮整线并标出 **800m 步行选房圈 / 1.5km 骑行圈**。
   - 内置全省 11 城 **39 个必看地标与枢纽**（如西湖湖滨、灵隐、西溪湿地、杭州东站）并支持搜索任意公司，同屏绘制并对比 **🚇 公交地铁（具体换乘站与票价） vs 🚲 电瓶车骑行 vs 🚗 驾车打车** 真实路线与耗时。
5. **零门槛智能选房工作台 + 原生标准 MCP 协议**
   - 提供动态 10 进 2 **缩圈漏斗池**、**⭐ 心愿单收藏与横向 PK**、**上下文免打字追问**，不写提示词也能轻松缩圈。
   - 内置标准 JSON-RPC 2.0 **OpenLivability MCP 服务**（支持 `stdio` 与 `HTTP POST /api/mcp`），暴露 4 大只读空间工具供任意 AI 助手直接调用。

---

## 数据底座与合规原则

- **40 套无条件开放（A 类）公共数据集全量激活**：覆盖生态与静谧（4）、住房与租金（6）、经济与生活成本（2）、交通与慢行（5）、医疗与养老（4）、社区与文体教育（7）、商业烟火与旅游（7）、职场与科创产业（5）。
- **PII Zero 零隐私采集**：原始政务表仅做区县/小区级空间聚合；前端免注册、不采集个人隐私信息，心愿单仅存于浏览器本地 `localStorage`。
- **全链路密钥服务端隔离**：DeepSeek 与高德地图安全签名密钥（`jscode`）均托管在服务端隔离环境并通过受控反向代理 `/_AMapService/*` 鉴权，严禁下发至前端或写入代码仓库。

完整文档请参见：
- [数据安全与合规说明](提交材料/02_栖居浙里_数据安全与合规说明.md)
- [公共数据应用建议](提交材料/03_栖居浙里_公共数据应用建议.md)

---

## 快速本地运行

### 环境依赖
- Python 3.10+（需安装 `httpx`：`pip install httpx`）
- Node.js 18+（仅修改前端代码重新编译时需要；仓库已预置构建产物或可一键 `npm run build`）

### 1. 启动服务（开箱即用，无外部密钥亦可运行本地空间模式）
```bash
git clone https://github.com/SageWhiteDog/OpenLivability.git
cd OpenLivability
pip install httpx
./start.sh
```
浏览器打开：`http://127.0.0.1:8088`

### 2. （可选）配置大模型与高德实时代理密钥
- **在线演示版（GitHub Pages）**：打开 [在线交互 Demo](https://sagewhitedog.github.io/OpenLivability/)，默认使用免费的浏览器本地空间引擎（绝不消耗作者密钥）；如需接入大模型深度对话，可直接在左侧 **「买手·缩圈」→「配置个人 API」** 中填入自己的 DeepSeek / OpenAI 兼容 Key（仅存本机浏览器 `localStorage`，直连所选模型服务商）。
- **本地完整运行**：在项目根目录创建 `.env.local`（已被 `.gitignore` 忽略，切勿提交）：
```bash
DEEPSEEK_API_KEY=your_deepseek_api_key
AMAP_JS_KEY=your_amap_js_key
AMAP_SECURITY_CODE=your_amap_security_code
```
> 即使未配置任何外部 API Key，系统仍可依托本地确定性空间引擎、40 套公共数据底座与开源矢量底图完整体验全部核心选城、聚光灯体检与离线估算功能。

### 3. 接入原生 MCP 服务
支持本地 `stdio` 自检或挂接到 Antigravity / Claude Desktop / Cursor：
```bash
python3 server/mcp_server.py --self-test
```
客户端配置示例（`mcp_config.json`）：
```json
{
  "mcpServers": {
    "openlivability-zhejiang": {
      "command": "python3",
      "args": ["/path/to/OpenLivability/server/mcp_server.py"]
    }
  }
}
```
或直接通过 HTTP JSON-RPC 2.0 调用：`POST http://127.0.0.1:8088/api/mcp`

---

## 目录结构

```text
├── server/
│   ├── app.py                 # Python 后端服务（空间引擎、AI 顾问、高德安全代理、MCP 网关）
│   └── mcp_server.py          # 原生标准 JSON-RPC 2.0 MCP 服务（4 大空间工具）
├── webapp/
│   ├── src/                   # React + TypeScript + Tailwind + MapLibre GL 前端源码
│   └── public/data/           # 编译后的浙江 11 市 90 县与 1,633 小区统一 WGS-84 空间数据
├── pipeline/                  # 40 套浙江公共数据清洗与空间聚合管线脚本
├── scripts/                   # 租金校准与端到端自动化验收脚本
├── gallery-assets/            # AdventureX Gallery 16:9 封面、Logo 与实机展示素材
├── 提交材料/                   # 赛事必交材料（路演 PPT PDF、数据合规说明、公共数据应用建议）
└── start.sh                   # 一键启动脚本
```

---

## License

MIT License · 公共数据集原始版权归浙江省及杭州市各政务数据开放主体所有。
