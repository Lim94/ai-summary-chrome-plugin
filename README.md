# Chatbot 对话步骤导航器

一个 Chrome 扩展，用于自动检测 Chatbot 回复中的步骤，并提供侧边栏导航功能。

## 功能特性

- **自动检测步骤**：自动识别 Chatbot 回复中的步骤格式（如 "1. 方法一"、"步骤一"、"Step 1" 等）
- **侧边栏步骤树**：在侧边栏中展示所有检测到的步骤，支持展开/折叠子步骤
- **点击跳转**：点击步骤即可平滑滚动到对话中的对应位置
- **状态标记**：可标记每个步骤的状态
  - ⏳ 待尝试
  - 🔄 尝试中
  - ✅ 已完成
  - ❌ 失败
- **实时更新**：新对话产生时自动检测并更新步骤列表，不影响主页面
- **进度统计**：显示总步骤数、已完成数和完成百分比
- **深色模式**：自动适配系统主题或手动切换

## 支持的平台

- ChatGPT (chat.openai.com, chatgpt.com)
- Claude (claude.ai)
- Gemini (gemini.google.com)
- Poe (poe.com)
- 其他 Chatbot 页面（通用检测）

## 安装方法

### 开发者模式安装

1. 下载或克隆此项目
2. 生成图标文件（见下方说明）
3. 打开 Chrome 浏览器，访问 `chrome://extensions/`
4. 开启右上角的 **开发者模式**
5. 点击 **加载已解压的扩展程序**
6. 选择项目文件夹 `chatbot-step-navigator`

### 生成图标文件

1. 用浏览器打开 `icons/generate-icons.html`
2. 点击每个图标的 **下载** 链接
3. 将下载的文件保存到 `icons` 文件夹中

或者使用任意图标替换 `icons` 文件夹中的图标文件。

## 使用方法

1. 安装扩展后，打开任意支持的 Chatbot 页面
2. 点击浏览器工具栏中的扩展图标，打开侧边栏
3. 与 Chatbot 对话后，扩展会自动检测回复中的步骤
4. 在侧边栏中：
   - 点击步骤标题跳转到对应位置
   - 使用状态按钮标记步骤进度
   - 点击刷新按钮手动刷新步骤列表

## 文件结构

```
chatbot-step-navigator/
├── manifest.json          # 扩展配置文件
├── background/
│   └── service-worker.js  # 后台服务
├── content/
│   ├── content.js         # 内容脚本主入口
│   └── step-detector.js   # 步骤检测模块
├── sidebar/
│   ├── sidebar.html       # 侧边栏 HTML
│   ├── sidebar.js         # 侧边栏逻辑
│   └── sidebar.css        # 侧边栏样式
├── styles/
│   └── content.css        # 内容脚本样式
├── icons/
│   ├── icon16.png         # 16x16 图标
│   ├── icon32.png         # 32x32 图标
│   ├── icon48.png         # 48x48 图标
│   ├── icon128.png        # 128x128 图标
│   └── generate-icons.html # 图标生成工具
└── README.md
```

## 技术实现

### 实时更新机制

使用 `MutationObserver` 监听 DOM 变化，配合防抖处理和 `requestAnimationFrame`，实现：
- 异步检测新内容中的步骤
- 不阻塞主页面渲染
- 避免频繁更新导致的性能问题

### 步骤检测算法

支持多种步骤格式：
- 数字编号：`1.`、`1)`、`1、`、`(1)`、`【1】`
- 中文序号：`方法一`、`步骤一`、`选项一`
- 英文格式：`Step 1`、`Method 1`、`Option A`
- Markdown 标题：`### 1. xxx`
- 有序列表：`<ol><li>...</li></ol>`

### 消息通信

```
Content Script <---> Service Worker <---> Sidebar
     ↓                                      ↑
  检测步骤 -----> 转发消息 -----> 更新 UI
```

## 配置选项

在设置面板中可调整：
- **自动检测步骤**：是否启用自动检测
- **高亮持续时间**：跳转时高亮显示的持续时间（毫秒）
- **主题**：跟随系统 / 浅色 / 深色

## 开发

### 调试

1. 打开 `chrome://extensions/`
2. 找到扩展，点击 **Service Worker** 打开后台调试
3. 在目标页面按 F12 打开开发者工具，查看 Console 中的日志

### 添加新平台支持

在 `content/content.js` 的 `platformConfigs` 对象中添加新平台配置：

```javascript
'example.com': {
  messageSelector: '.message-content',  // 消息元素选择器
  containerSelector: 'main',            // 容器元素选择器
  scrollContainer: 'main'               // 滚动容器选择器
}
```

## 许可证

MIT License
