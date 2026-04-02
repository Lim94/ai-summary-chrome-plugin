/**
 * Prompt 捕获模块
 * 通过监听用户输入行为来识别和捕获 Prompt
 * 
 * 核心原则：谁在输入 → 谁就是 prompt
 */

const PromptCapture = {
  // 状态
  state: {
    activeInput: null,          // 当前活跃的输入元素
    lastInputContent: '',       // 最近输入的内容
    capturedPrompts: [],        // 已捕获的 prompts
    isComposing: false,         // 是否正在输入法组合中
    lastCaptureTime: 0,         // 上次捕获时间（防重复）
  },

  // 配置
  config: {
    // 输入框选择器（覆盖主流 Chatbot）
    inputSelectors: [
      'textarea',
      '[contenteditable="true"]',
      '[role="textbox"]',
      'input[type="text"]',
      // ChatGPT
      '#prompt-textarea',
      '[data-id="root"]',
      // Claude
      '[class*="ProseMirror"]',
      // Gemini
      '[class*="input"]',
      'rich-textarea',
    ],
    // 发送按钮选择器
    sendButtonSelectors: [
      'button[data-testid="send-button"]',
      'button[aria-label*="Send"]',
      'button[aria-label*="发送"]',
      'button[class*="send"]',
      'button[type="submit"]',
      '[data-testid="send-button"]',
    ],
    // 最小有效 prompt 长度
    minPromptLength: 2,
    // Prompt 标题最大长度
    maxTitleLength: 50,
    // 预留配置位
    summaryTimeoutMs: 5000
  },

  // 回调函数
  onPromptCaptured: null,

  /**
   * 初始化
   */
  init(callback) {
    this.onPromptCaptured = callback;
    
    // 监听输入事件
    this.setupInputListeners();
    
    // 监听键盘事件（捕获发送）
    this.setupKeyboardListeners();
    
    // 监听点击事件（捕获发送按钮）
    this.setupClickListeners();
    
    // 监听 DOM 变化（处理动态加载的输入框）
    this.setupMutationObserver();
    
    console.log('[PromptCapture] 初始化完成');
  },

  /**
   * 设置输入监听
   */
  setupInputListeners() {
    // 使用捕获阶段确保能捕获所有输入
    document.addEventListener('input', (e) => {
      this.handleInput(e);
    }, true);

    // 监听 focus 确定活跃输入框
    document.addEventListener('focus', (e) => {
      if (this.isInputElement(e.target)) {
        this.state.activeInput = e.target;
      }
    }, true);

    // 监听输入法组合状态
    document.addEventListener('compositionstart', () => {
      this.state.isComposing = true;
    }, true);

    document.addEventListener('compositionend', (e) => {
      this.state.isComposing = false;
      this.handleInput(e);
    }, true);
  },

  /**
   * 设置键盘监听
   */
  setupKeyboardListeners() {
    document.addEventListener('keydown', (e) => {
      if (this.state.isComposing) return;

      const isSendKey = this.isSendKeyCombo(e);
      
      if (isSendKey && this.state.activeInput) {
        const snapshotContent = this.state.lastInputContent || this.getInputContent(this.state.activeInput);
        setTimeout(() => {
          this.capturePromptWithContent(snapshotContent);
        }, 10);
      }
    }, true);
  },

  /**
   * 设置点击监听
   */
  setupClickListeners() {
    document.addEventListener('click', (e) => {
      const target = e.target;
      
      if (this.isSendButton(target)) {
        const snapshotContent = this.state.lastInputContent || this.getInputContent(this.state.activeInput);
        setTimeout(() => {
          this.capturePromptWithContent(snapshotContent);
        }, 10);
      }
    }, true);
  },

  /**
   * 设置 MutationObserver 监听动态输入框
   */
  setupMutationObserver() {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            // 检查新增的节点是否是输入框
            if (this.isInputElement(node)) {
              this.bindInputElement(node);
            }
            // 检查新增节点的子元素
            const inputs = node.querySelectorAll?.(this.config.inputSelectors.join(','));
            inputs?.forEach(input => this.bindInputElement(input));
          }
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  },

  /**
   * 处理输入事件
   */
  handleInput(e) {
    const target = e.target;
    
    if (!this.isInputElement(target)) return;

    this.state.activeInput = target;
    this.state.lastInputContent = this.getInputContent(target);
  },

  /**
   * 检查是否是输入元素
   */
  isInputElement(element) {
    if (!element || !element.matches) return false;
    
    return this.config.inputSelectors.some(selector => {
      try {
        return element.matches(selector);
      } catch {
        return false;
      }
    });
  },

  /**
   * 绑定输入元素
   */
  bindInputElement(element) {
    // 标记已绑定
    if (element.dataset.promptCapturebound) return;
    element.dataset.promptCaptureBound = 'true';
    
    // 如果当前没有活跃输入框，设置这个
    if (!this.state.activeInput) {
      this.state.activeInput = element;
    }
  },

  /**
   * 检查是否是发送快捷键
   */
  isSendKeyCombo(e) {
    // Enter（不带 Shift）
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      // 某些平台需要 Ctrl+Enter
      // 如果在 textarea 中且不需要 Ctrl，则 Enter 就是发送
      return true;
    }
    
    // Ctrl + Enter
    if (e.key === 'Enter' && e.ctrlKey) {
      return true;
    }
    
    // Cmd + Enter (Mac)
    if (e.key === 'Enter' && e.metaKey) {
      return true;
    }
    
    return false;
  },

  /**
   * 检查是否是发送按钮
   */
  isSendButton(element) {
    if (!element) return false;

    // 直接匹配选择器
    const matches = this.config.sendButtonSelectors.some(selector => {
      try {
        return element.matches(selector) || element.closest(selector);
      } catch {
        return false;
      }
    });

    if (matches) return true;

    // 检查按钮文本/属性
    const text = (element.textContent || '').toLowerCase();
    const ariaLabel = (element.getAttribute('aria-label') || '').toLowerCase();
    
    const sendKeywords = ['send', '发送', 'submit', '提交'];
    return sendKeywords.some(keyword => 
      text.includes(keyword) || ariaLabel.includes(keyword)
    );
  },

  /**
   * 获取输入框内容
   */
  getInputContent(element) {
    if (!element) return '';

    // contenteditable
    if (element.getAttribute('contenteditable') === 'true') {
      return element.textContent || element.innerText || '';
    }

    // textarea / input
    if (element.value !== undefined) {
      return element.value;
    }

    // 其他情况
    return element.textContent || '';
  },

  /**
   * 使用快照内容捕获 Prompt（在发送瞬间立即保存的内容）
   */
  capturePromptWithContent(snapshotContent) {
    let content = snapshotContent || this.state.lastInputContent;

    if (!content && this.state.activeInput) {
      content = this.getInputContent(this.state.activeInput);
    }

    content = content?.trim();
    if (!content || content.length < this.config.minPromptLength) {
      return;
    }

    const now = Date.now();
    const lastPrompt = this.state.capturedPrompts[this.state.capturedPrompts.length - 1];
    if (lastPrompt && now - this.state.lastCaptureTime < 2000 && lastPrompt.content === content) {
      console.log('[PromptCapture] 跳过重复 Prompt');
      return;
    }

    const prompt = {
      id: `prompt-${now}`,
      type: 'prompt',
      content: content,
      title: this.generateTitle(content),
      titleSource: 'raw',
      timestamp: now,
      children: [],
      status: 'active',
      aiHeadingStatus: 'idle',
      aiHeadingError: '',
      collapsed: false,
    };

    this.state.capturedPrompts.push(prompt);
    this.state.lastCaptureTime = now;
    this.state.lastInputContent = '';

    if (this.onPromptCaptured) {
      this.onPromptCaptured(prompt);
    }

    console.log('[PromptCapture] 捕获 Prompt:', prompt.title);
    return prompt;
  },

  /**
   * 捕获 Prompt（兼容旧调用）
   */
  capturePrompt() {
    return this.capturePromptWithContent(null);
  },

  /**
   * 生成 Prompt 标题
   */
  generateTitle(content) {
    // 移除多余空白
    let title = content.replace(/\s+/g, ' ').trim();
    
    // 截取前 N 个字符
    if (title.length > this.config.maxTitleLength) {
      title = title.substring(0, this.config.maxTitleLength) + '...';
    }
    
    return title;
  },

  /**
   * 获取所有捕获的 Prompts
   */
  getPrompts() {
    return this.state.capturedPrompts;
  },

  /**
   * 获取最新的 Prompt
   */
  getLatestPrompt() {
    const prompts = this.state.capturedPrompts;
    return prompts[prompts.length - 1] || null;
  },

  /**
   * 为最新的 Prompt 添加步骤
   */
  addStepsToLatestPrompt(steps) {
    const latestPrompt = this.getLatestPrompt();
    if (latestPrompt && steps?.length) {
      latestPrompt.children = steps;
    }
  },

  /**
   * 清空所有 Prompts
   */
  clear() {
    this.state.capturedPrompts = [];
    this.state.lastInputContent = '';
  },

  /**
   * 手动添加 Prompt（用于从 DOM 恢复）
   */
  addPrompt(content, timestamp = Date.now()) {
    const prompt = {
      id: `prompt-${timestamp}`,
      type: 'prompt',
      content: content,
      title: this.generateTitle(content),
      titleSource: 'raw',
      timestamp: timestamp,
      children: [],
      status: 'active',
      aiHeadingStatus: 'idle',
      aiHeadingError: '',
      collapsed: false,
    };
    
    this.state.capturedPrompts.push(prompt);
    return prompt;
  }
};

// 导出
if (typeof window !== 'undefined') {
  window.PromptCapture = PromptCapture;
}
