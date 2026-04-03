/**
 * Content Script - 主入口
 * 负责 DOM 监听、步骤检测、Prompt 捕获和与 sidebar 通信
 */

(function() {
  'use strict';

  // 状态管理
  const state = {
    prompts: [],           // Prompt 列表（一级）
    orphanSteps: [],       // 无归属的步骤
    isEnabled: true,
    lastUpdateTime: 0,
    updateDebounceMs: 300,
    lastProcessedMessageCount: 0,
    currentUrl: window.location.href,
    settings: {
      enableContentHeadingDetection: false
    },
    headingRecognition: {
      settleDelayMs: 2000,
      timerByPromptId: {},
      lastTextByPromptId: {},
      lastRecognizedTextByPromptId: {}
    },
    headingApiInFlightByPromptId: {},
    highlights: []
  };
  const TITLE_SUMMARY_TIMEOUT_MS = 30000;

  function isRuntimeAvailable() {
    try {
      return typeof chrome !== 'undefined' && !!chrome.runtime?.id;
    } catch {
      return false;
    }
  }

  // Chatbot 平台配置
  const platformConfigs = {
    'chat.openai.com': {
      messageSelector: '[data-message-author-role="assistant"]',
      userMessageSelector: '[data-message-author-role="user"]',
      containerSelector: 'main',
      scrollContainer: 'main'
    },
    'chatgpt.com': {
      messageSelector: '[data-message-author-role="assistant"]',
      userMessageSelector: '[data-message-author-role="user"]',
      containerSelector: 'main',
      scrollContainer: 'main'
    },
    'claude.ai': {
      messageSelector: '[data-testid="assistant-message"], .font-claude-message',
      userMessageSelector: '[data-testid="user-message"], .font-user-message',
      containerSelector: 'main, [class*="conversation"]',
      scrollContainer: '[class*="scroll"]'
    },
    'gemini.google.com': {
      messageSelector: '.model-response-text, [class*="response"]',
      userMessageSelector: '.user-query-text, [class*="query"]',
      containerSelector: 'main',
      scrollContainer: 'main'
    },
    'poe.com': {
      messageSelector: '[class*="Message_botMessageBubble"]',
      userMessageSelector: '[class*="Message_humanMessageBubble"]',
      containerSelector: '[class*="ChatMessages"]',
      scrollContainer: '[class*="ChatMessages"]'
    },
    'chat.deepseek.com': {
      messageSelector: '.ds-markdown.ds-markdown--block, .ds-markdown, [class*="assistant"] [class*="markdown"]',
      userMessageSelector: 'textarea#chat-input, [class*="user"], [class*="question"], [data-role="user"]',
      containerSelector: 'main, [class*="chat"], [class*="conversation"]',
      scrollContainer: 'main'
    },
    'yuanbao.tencent.com': {
      messageSelector: '.agent-chat__list__item__content, [class*="agent-chat"] [class*="content"], [class*="ai"] [class*="content"]',
      userMessageSelector: '[class*="user"] [class*="content"], [class*="question"], [data-role="user"]',
      containerSelector: 'main, [class*="agent-chat"], [class*="chat"]',
      scrollContainer: 'main'
    },
    'default': {
      messageSelector: '[class*="assistant"], [class*="bot"], [class*="response"], [class*="ai-message"]',
      userMessageSelector: '[class*="user"], [class*="human"], [class*="query"]',
      containerSelector: 'main, #app, .app, body',
      scrollContainer: null
    }
  };

  /**
   * 获取当前平台配置
   */
  function getPlatformConfig() {
    const hostname = window.location.hostname;
    return platformConfigs[hostname] || platformConfigs['default'];
  }

  /**
   * 初始化
   */
  function init() {
    console.log('[步骤导航器] 初始化中...');
    
    // 等待页面加载完成
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onReady);
    } else {
      onReady();
    }
  }

  /**
   * 页面就绪后执行
   */
  function onReady() {
    loadRuntimeSettings();
    setupSettingsListener();
    initPromptCapture();
    scanExistingConversation();
    setupMutationObserver();
    setupMessageListener();
    setupUrlChangeDetection();
    injectHighlightStyles();
    
    console.log('[步骤导航器] 初始化完成');
  }

  /**
   * 初始化 Prompt 捕获
   */
  function initPromptCapture() {
    if (typeof PromptCapture !== 'undefined') {
      PromptCapture.init((prompt) => {
        if (isDuplicatePrompt(prompt.content)) {
          console.log('[步骤导航器] 跳过重复 Prompt:', prompt.title);
          return;
        }

        console.log('[步骤导航器] 新 Prompt:', prompt.title);
        state.prompts.push(prompt);
        maybeSummarizePromptTitle(prompt);
        scheduleStepScan(prompt);
        notifySidebar();
      });
    } else {
      console.warn('[步骤导航器] PromptCapture 模块未加载');
    }
  }

  function queryAllBySelectors(selectors) {
    const list = Array.isArray(selectors) ? selectors : [selectors];
    const merged = [];
    list.forEach((selector) => {
      if (!selector) return;
      try {
        document.querySelectorAll(selector).forEach((el) => merged.push(el));
      } catch {
        // 忽略非法选择器
      }
    });
    return Array.from(new Set(merged));
  }

  function normalizeTextForMatch(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[^\p{L}\p{N}]/gu, '');
  }

  function sortByDomOrder(elements) {
    return [...elements].sort((a, b) => {
      if (a === b) return 0;
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
  }

  function normalizeMessageElements(elements, role = 'ai') {
    const rootHints = role === 'user'
      ? [
          '[data-message-author-role="user"]',
          '[data-role="user"]',
          '[data-testid*="user-message"]',
          '[class*="humanMessage"]',
          '[class*="user-message"]',
          '[class*="question"]'
        ]
      : [
          '[data-message-author-role="assistant"]',
          '[data-role="assistant"]',
          '[data-testid*="assistant-message"]',
          '[class*="agent-chat__list__item"]',
          '[class*="assistant-message"]',
          '[class*="bot-message"]',
          '[class*="conversation-turn"]',
          'article'
        ];

    const roots = (elements || []).map((el) => {
      if (!el) return null;
      for (const selector of rootHints) {
        try {
          const closest = el.closest(selector);
          if (closest) return closest;
        } catch {
          // ignore invalid selector
        }
      }
      return el;
    }).filter(Boolean);

    const deduped = [];
    roots.forEach((node) => {
      const textLen = (node.textContent || '').trim().length;
      if (textLen === 0) return;

      const existedIndex = deduped.findIndex((item) => item === node || item.contains(node) || node.contains(item));
      if (existedIndex < 0) {
        deduped.push(node);
        return;
      }

      const existed = deduped[existedIndex];
      const existedLen = (existed.textContent || '').trim().length;
      // 同消息的嵌套节点保留信息量更大的那个
      if (textLen > existedLen) {
        deduped[existedIndex] = node;
      }
    });

    return sortByDomOrder(Array.from(new Set(deduped)));
  }

  function getConversationMessages(config) {
    let userMessages = Array.from(document.querySelectorAll(config.userMessageSelector));
    let aiMessages = Array.from(document.querySelectorAll(config.messageSelector));

    const fallbackAiSelectors = [
      '[data-message-author-role="assistant"]',
      'article [data-message-author-role="assistant"]',
      '[data-role="assistant"]',
      '[data-testid*="assistant-message"]',
      '[class*="assistant-message"]',
      '[class*="bot-message"]',
      '[class*="model-response"]',
      '[class*="conversation-turn"]',
      '.ds-markdown.ds-markdown--block',
      '.agent-chat__list__item__content'
    ];
    const fallbackUserSelectors = [
      '[data-message-author-role="user"]',
      'article [data-message-author-role="user"]',
      '[data-role="user"]',
      '[data-testid*="user-message"]',
      '[class*="user-message"]',
      '[class*="human-message"]',
      'textarea#chat-input'
    ];

    // 平台结构变化时的兜底策略，避免“完全检测不到步骤”
    if (aiMessages.length === 0) {
      aiMessages = queryAllBySelectors(fallbackAiSelectors);
    }
    if (userMessages.length === 0) {
      userMessages = queryAllBySelectors(fallbackUserSelectors);
    }

    const isComposerElement = (el) => {
      if (!el) return true;
      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'INPUT') return true;
      if (el.getAttribute?.('contenteditable') === 'true') return true;
      const className = String(el.className || '').toLowerCase();
      const id = String(el.id || '').toLowerCase();
      return className.includes('input') || className.includes('composer') || id.includes('chat-input');
    };

    // 过滤明显为空的节点与输入区节点，降低误识别和索引错位
    aiMessages = aiMessages.filter(el => (el?.textContent || '').trim().length > 6);
    userMessages = userMessages
      .filter(el => !isComposerElement(el))
      .filter(el => (el?.textContent || '').trim().length > 3);

    aiMessages = normalizeMessageElements(aiMessages, 'ai');
    userMessages = normalizeMessageElements(userMessages, 'user');

    return { userMessages, aiMessages };
  }

  function markRuleHeadingSource(steps, messageElement) {
    (steps || []).forEach((step) => {
      if (messageElement) {
        step.element = messageElement;
      }
      step.headingSource = step.headingSource || 'rule';
      (step.subSteps || []).forEach((subStep) => {
        subStep.headingSource = subStep.headingSource || 'rule';
      });
    });
  }

  function attachMessageRefToSteps(steps, messageElement, aiMessageIndex = -1) {
    (steps || []).forEach((step) => {
      step.element = messageElement || step.element;
      step.aiMessageIndex = aiMessageIndex;
      step.headingSource = step.headingSource || 'rule';
      (step.subSteps || []).forEach((subStep) => {
        subStep.element = messageElement || subStep.element;
        subStep.aiMessageIndex = aiMessageIndex;
        subStep.headingSource = subStep.headingSource || 'rule';
      });
    });
  }

  /**
   * 检查是否为重复 Prompt（2秒内相同内容视为重复）
   */
  function isDuplicatePrompt(content) {
    if (!content || state.prompts.length === 0) return false;
    const last = state.prompts[state.prompts.length - 1];
    return last.content === content && (Date.now() - last.timestamp < 3000);
  }

  /**
   * 扫描已存在的对话（页面刷新后恢复）
   */
  function scanExistingConversation() {
    const config = getPlatformConfig();
    
    // 获取所有用户消息和 AI 消息
    const { userMessages, aiMessages } = getConversationMessages(config);
    
    console.log(`[步骤导航器] 扫描到 ${userMessages.length} 条用户消息, ${aiMessages.length} 条 AI 消息`);

    // 如果没有用户消息但有 AI 消息，创建一个默认 Prompt
    if (userMessages.length === 0 && aiMessages.length > 0) {
      const defaultPrompt = {
        id: 'prompt-default',
        type: 'prompt',
        content: '对话',
        title: '当前对话',
        titleSource: 'raw',
        timestamp: Date.now(),
        children: [],
        status: 'active',
        aiHeadingStatus: 'idle',
        aiHeadingError: '',
        collapsed: false,
      };
      state.prompts.push(defaultPrompt);
      
      // 扫描所有 AI 消息的步骤
      aiMessages.forEach((msg, aiIndex) => {
        const steps = StepDetector.extractFromElement(msg, {
          enableContentHeadingDetection: false
        });
        attachMessageRefToSteps(steps, msg, aiIndex);
        defaultPrompt.children.push(...steps);
      });
      if (state.settings.enableContentHeadingDetection) {
        const latestAiMsg = aiMessages[aiMessages.length - 1];
        if (latestAiMsg) {
          defaultPrompt.answerElement = latestAiMsg;
          defaultPrompt.aiMessageIndex = aiMessages.length - 1;
          scheduleHeadingRecognitionForCompletedAnswer(defaultPrompt, latestAiMsg);
        }
      }
    } else {
      const existingContents = new Set(state.prompts.map(p => p.content));

      userMessages.forEach((userMsg, index) => {
        const content = userMsg.textContent?.trim() || `问题 ${index + 1}`;

        if (existingContents.has(content)) return;

        const prompt = {
          id: `prompt-existing-${index}`,
          type: 'prompt',
          content: content,
          title: generateTitle(content),
          titleSource: 'raw',
          timestamp: Date.now() - (userMessages.length - index) * 1000,
          children: [],
          status: 'active',
          aiHeadingStatus: 'idle',
          aiHeadingError: '',
          collapsed: false,
          element: userMsg,
        };
        
        if (index < aiMessages.length) {
          const aiMsg = aiMessages[index];
          const steps = StepDetector.extractFromElement(aiMsg, {
            enableContentHeadingDetection: false
          });
          attachMessageRefToSteps(steps, aiMsg, index);
          prompt.children = steps;
          prompt.answerElement = aiMsg;
          prompt.aiMessageIndex = index;
          if (state.settings.enableContentHeadingDetection) {
            scheduleHeadingRecognitionForCompletedAnswer(prompt, aiMsg);
          }
        }
        
        state.prompts.push(prompt);
        existingContents.add(content);
        
        if (typeof PromptCapture !== 'undefined') {
          PromptCapture.addPrompt(content, prompt.timestamp);
        }
      });

    }

    loadHighlights();

    // 通知 sidebar
    if (state.prompts.length > 0) {
      notifySidebar();
    }
  }

  async function loadHighlights() {
    try {
      const conversationId = getConversationId();
      const result = await chrome.storage.local.get([`highlights_${conversationId}`]);
      state.highlights = result[`highlights_${conversationId}`] || [];
    } catch {}
  }

  /**
   * 生成标题
   */
  function generateTitle(content) {
    let title = (content || '').replace(/\s+/g, ' ').trim();
    if (title.length > 50) {
      title = title.substring(0, 50) + '...';
    }
    return title || '未命名';
  }

  async function maybeSummarizePromptTitle(prompt) {
    if (!prompt?.content) return;

    const fallback = prompt.title || generateTitle(prompt.content);

    try {
      const result = await chrome.storage.local.get(['settings']);
      const settings = result?.settings || {};

      if (!settings.titleSummaryEnabled) return;
      const apiUrl = (settings.titleSummaryApiUrl || '').trim();
      const apiKey = (settings.titleSummaryApiKey || '').trim();
      const model = (settings.titleSummaryModel || 'gpt-4o-mini').trim();
      if (!apiUrl || !apiKey || !model) return;

      const requestPayload = {
        model,
        temperature: 0.2,
        max_tokens: 32,
        messages: [
          {
            role: 'system',
            content: '你是标题压缩助手。请把用户问题压缩为一条简洁中文标题，不超过18个汉字，不要加引号和标点结尾。'
          },
          {
            role: 'user',
            content: prompt.content
          }
        ]
      };

      const { ok, data } = await sendChatCompletionWithFallback(apiUrl, apiKey, requestPayload);
      if (!ok) return;
      const summary = extractAssistantText(data);
      const normalized = summary ? summary.replace(/\s+/g, ' ').slice(0, 24) : '';
      if (normalized && isSummaryRelevant(normalized, prompt.content)) {
        prompt.title = normalized;
        prompt.titleSource = 'ai';
        notifySidebar();
      } else {
        prompt.title = fallback;
        prompt.titleSource = 'raw';
      }
    } catch {
      // 忽略总结失败，保留 fallback 标题
    }
  }

  function isSummaryRelevant(summary, originalContent) {
    const s = (summary || '').toLowerCase();
    const o = (originalContent || '').toLowerCase();
    if (!s || !o) return false;
    if (o.includes(s)) return true;

    const compactSummary = s.replace(/[^a-z0-9\u4e00-\u9fa5]/gi, '');
    const compactOriginal = o.replace(/[^a-z0-9\u4e00-\u9fa5]/gi, '');
    if (!compactSummary || !compactOriginal) return false;

    let common = 0;
    const chars = new Set(compactOriginal.split(''));
    compactSummary.split('').forEach(ch => {
      if (chars.has(ch)) common++;
    });
    return common >= Math.max(2, Math.floor(compactSummary.length * 0.25));
  }

  /**
   * 为新 Prompt 调度步骤扫描
   */
  function scheduleStepScan(prompt) {
    // 多次扫描，因为 AI 回复是流式的
    const scanTimes = [500, 1500, 3000, 5000, 10000];
    
    scanTimes.forEach(delay => {
      setTimeout(() => {
        scanStepsForLatestPrompt();
      }, delay);
    });
  }

  /**
   * 扫描最新 Prompt 的步骤
   */
  function scanStepsForLatestPrompt() {
    const config = getPlatformConfig();
    let messages = Array.from(document.querySelectorAll(config.messageSelector));
    if (messages.length === 0) {
      messages = getConversationMessages(config).aiMessages;
    }
    
    if (messages.length === 0) return;
    
    // 获取最新的 AI 消息
    const latestMessage = messages[messages.length - 1];
    const latestAiMessageIndex = Math.max(0, messages.length - 1);
    
    // 获取最新的 Prompt（优先真实用户问题，避免 fallback Prompt 抢占）
    const latestPrompt = getLatestPromptForScan();
    
    if (!latestPrompt) return;
    latestPrompt.answerElement = latestMessage;
    latestPrompt.aiMessageIndex = latestAiMessageIndex;

    // AI 结果成功后，避免规则结果再次回填覆盖
    if (state.settings.enableContentHeadingDetection && latestPrompt.aiHeadingStatus === 'success') {
      scheduleHeadingRecognitionForCompletedAnswer(latestPrompt, latestMessage);
      return;
    }

    // 扫描步骤
    const steps = StepDetector.extractFromElement(latestMessage, {
      enableContentHeadingDetection: false
    });
    attachMessageRefToSteps(steps, latestMessage, latestAiMessageIndex);
    
    // 更新 Prompt 的子步骤（合并而非替换，处理流式更新）
    const existingIds = new Set(latestPrompt.children.map(s => s.title));
    const newSteps = steps.filter(s => !existingIds.has(s.title));
    
    if (newSteps.length > 0) {
      latestPrompt.children.push(...newSteps);
      notifySidebar();
    }

    // 等 AI 回复稳定后，再调用 API 识别一级标题
    scheduleHeadingRecognitionForCompletedAnswer(latestPrompt, latestMessage);
  }

  function getLatestPromptForScan() {
    if (!state.prompts.length) return null;
    const nonDefault = [...state.prompts].reverse().find((prompt) => {
      const content = String(prompt?.content || '').trim();
      return content && content !== '对话';
    });
    return nonDefault || state.prompts[state.prompts.length - 1];
  }

  function scheduleHeadingRecognitionForCompletedAnswer(prompt, messageElement) {
    if (!prompt?.id || !messageElement || !state.settings.enableContentHeadingDetection) {
      return;
    }

    const text = (messageElement.textContent || '').trim();
    if (!text) return;

    const lastRecognized = state.headingRecognition.lastRecognizedTextByPromptId[prompt.id];
    if (prompt.aiHeadingStatus === 'success' && lastRecognized && lastRecognized === text) {
      return;
    }

    if (prompt.aiHeadingStatus !== 'parsing') {
      prompt.aiHeadingStatus = 'parsing';
      prompt.aiHeadingError = '';
      notifySidebar();
    }

    state.headingRecognition.lastTextByPromptId[prompt.id] = text;

    const oldTimer = state.headingRecognition.timerByPromptId[prompt.id];
    if (oldTimer) {
      clearTimeout(oldTimer);
    }

    state.headingRecognition.timerByPromptId[prompt.id] = setTimeout(async () => {
      const latestText = (messageElement.textContent || '').trim();
      const stableText = state.headingRecognition.lastTextByPromptId[prompt.id];
      if (!latestText || latestText !== stableText) {
        return;
      }

      await recognizeHeadingsByApi(prompt, latestText, messageElement);
    }, state.headingRecognition.settleDelayMs);
  }

  async function recognizeHeadingsByApi(prompt, content, messageElement) {
    if (!prompt?.id || !content) return;
    if (state.headingApiInFlightByPromptId[prompt.id]) return;

    state.headingApiInFlightByPromptId[prompt.id] = true;
    try {
      const result = await chrome.storage.local.get(['settings']);
      const settings = result?.settings || {};
      const apiUrl = normalizeChatCompletionsEndpoint((settings.titleSummaryApiUrl || '').trim());
      const apiKey = (settings.titleSummaryApiKey || '').trim();
      const model = (settings.titleSummaryModel || 'gpt-4o-mini').trim();

      if (!apiUrl || !apiKey || !model) {
        prompt.aiHeadingStatus = 'error';
        prompt.aiHeadingError = '未配置 AI 导航的 API/Key/模型';
        notifySidebar();
        return;
      }

      const requestPayload = {
        model,
        temperature: 0,
        max_tokens: 256,
        messages: [
          {
            role: 'system',
            content: '你是结构化提取助手。只提取文本中的一级标题，并严格返回 JSON 数组字符串，如 ["标题A","标题B"]。如果没有一级标题，返回 []。'
          },
          {
            role: 'user',
            content: content
          }
        ]
      };

      const { ok, data, error, status } = await sendChatCompletionWithFallback(apiUrl, apiKey, requestPayload);
      if (!ok) {
        if (prompt.aiHeadingStatus !== 'success') {
          prompt.aiHeadingStatus = 'error';
          prompt.aiHeadingError = error || `HTTP ${status || 500}`;
          notifySidebar();
        }
        return;
      }
      const raw = extractAssistantText(data);
      const headings = parseHeadingArray(raw);
      if (!headings.length) {
        prompt.aiHeadingStatus = 'empty';
        prompt.aiHeadingError = '未提取到一级标题';
        notifySidebar();
        return;
      }

      const normalizedHeadings = Array.from(new Set(
        headings
          .map((title) => (title || '').trim())
          .filter(Boolean)
      ));

      if (!normalizedHeadings.length) {
        prompt.aiHeadingStatus = 'empty';
        prompt.aiHeadingError = 'AI 返回标题为空';
        notifySidebar();
        return;
      }

      const oldStatusByTitle = new Map(
        (prompt.children || []).map((step) => [String(step.title || '').trim(), step.status || 'pending'])
      );
      const aiMessageIndex = typeof prompt.aiMessageIndex === 'number' ? prompt.aiMessageIndex : -1;

      // AI 一级标题覆盖规则一级标题，避免规则与 AI 混杂
      prompt.children = normalizedHeadings.map((title, index) => ({
        id: `ai-heading-${prompt.id}-${Date.now()}-${index}`,
        number: index + 1,
        title,
        fullText: `# ${title}`,
        element: messageElement,
        aiMessageIndex,
        subSteps: [],
        status: oldStatusByTitle.get(title) || 'pending',
        headingSource: 'ai'
      }));
      prompt.answerElement = messageElement;

      prompt.aiHeadingStatus = 'success';
      prompt.aiHeadingError = '';
      state.headingRecognition.lastRecognizedTextByPromptId[prompt.id] = content;
      notifySidebar();
    } catch {
      // API 识别失败不影响主流程
      if (prompt.aiHeadingStatus !== 'success') {
        prompt.aiHeadingStatus = 'error';
        prompt.aiHeadingError = 'AI 解析异常或超时';
        notifySidebar();
      }
    } finally {
      state.headingApiInFlightByPromptId[prompt.id] = false;
    }
  }

  function extractAssistantText(data) {
    const content = data?.choices?.[0]?.message?.content;
    const normalized = normalizeModelOutput(content);
    if (normalized) return normalized;

    // 少数接口会把结果放在其他字段，兜底取常见字段
    const fallback = data?.output_text || data?.text || '';
    return normalizeModelOutput(fallback);
  }

  function normalizeModelOutput(content) {
    let text = '';

    if (Array.isArray(content)) {
      text = content
        .map((item) => {
          if (typeof item === 'string') return item;
          if (item && typeof item.text === 'string') return item.text;
          return '';
        })
        .join('\n');
    } else if (typeof content === 'string') {
      text = content;
    } else if (content != null) {
      text = String(content);
    }

    if (!text) return '';

    // 去除推理模型常见的思考块，避免污染标题提取
    text = text.replace(/<think[\s\S]*?<\/think>/gi, '');
    text = text.replace(/<thinking[\s\S]*?<\/thinking>/gi, '');
    return text.trim();
  }

  function parseHeadingArray(rawText) {
    const cleanText = normalizeModelOutput(rawText);
    if (!cleanText) return [];

    try {
      const parsed = JSON.parse(cleanText);
      if (Array.isArray(parsed)) {
        return parsed.filter(item => typeof item === 'string');
      }
    } catch {
      // 兼容非标准返回格式
    }

    const arrayMatch = cleanText.match(/\[[\s\S]*\]/);
    if (arrayMatch) {
      try {
        const parsed = JSON.parse(arrayMatch[0]);
        if (Array.isArray(parsed)) {
          return parsed.filter(item => typeof item === 'string');
        }
      } catch {
        // ignore
      }
    }

    return cleanText
      .split('\n')
      .map(line => line.replace(/^[-*#\d.\s]+/, '').trim())
      .filter(Boolean);
  }

  function normalizeChatCompletionsEndpoint(inputUrl) {
    if (!inputUrl) return '';
    try {
      const url = new URL(inputUrl);
      if (!url.pathname.includes('/chat/completions')) {
        if (url.pathname.includes('/v1/')) {
          url.pathname = '/v1/chat/completions';
        } else {
          url.pathname = '/v1/chat/completions';
        }
      }
      return url.toString();
    } catch {
      return inputUrl;
    }
  }

  async function sendChatCompletionWithFallback(apiUrl, apiKey, payload) {
    const baseHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    };

    const compactPayload = {
      model: payload.model,
      messages: payload.messages
    };

    const attempts = [
      payload,
      {
        ...payload,
        max_completion_tokens: payload.max_tokens || 256
      },
      compactPayload,
      {
        ...compactPayload,
        max_tokens: payload.max_tokens || 256
      }
    ];

    let lastError = null;
    let lastStatus = null;

    for (const body of attempts) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TITLE_SUMMARY_TIMEOUT_MS);
      try {
        const response = await fetch(apiUrl, {
          method: 'POST',
          headers: baseHeaders,
          body: JSON.stringify(body),
          signal: controller.signal
        });
        const data = await response.json().catch(() => null);

        const businessError = getBusinessErrorMessage(data);
        if (response.ok && !businessError) {
          return { ok: true, data };
        }

        lastStatus = response.status;
        lastError = businessError || data?.error?.message || `HTTP ${response.status}`;

        // 鉴权类错误无需多次重试
        if (response.status === 401 || response.status === 403) {
          break;
        }
      } catch (error) {
        lastError = error?.name === 'AbortError' ? '请求超时' : (error?.message || '网络异常');
        lastStatus = 0;
        break;
      } finally {
        clearTimeout(timeout);
      }
    }

    return { ok: false, data: null, error: lastError, status: lastStatus };
  }

  function getBusinessErrorMessage(data) {
    if (!data || typeof data !== 'object') return '';

    if (data?.error?.message) {
      return String(data.error.message);
    }

    const statusCode = data?.base_resp?.status_code;
    const statusMsg = data?.base_resp?.status_msg;
    if (typeof statusCode === 'number' && statusCode !== 0) {
      return String(statusMsg || `status_code=${statusCode}`);
    }

    if (typeof statusCode === 'string' && statusCode !== '0') {
      return String(statusMsg || `status_code=${statusCode}`);
    }

    return '';
  }

  /**
   * 设置 MutationObserver 进行实时监听
   */
  function setupMutationObserver() {
    const config = getPlatformConfig();
    
    let container = null;
    const selectors = config.containerSelector.split(',').map(s => s.trim());
    
    for (const selector of selectors) {
      container = document.querySelector(selector);
      if (container) break;
    }
    
    if (!container) {
      container = document.body;
    }

    const observer = new MutationObserver((mutations) => {
      requestAnimationFrame(() => {
        debouncedScan();
      });
    });

    observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true
    });

    console.log('[步骤导航器] DOM 监听已启动');
  }

  /**
   * 检测 SPA 路由变化（如切换新对话）
   */
  function setupUrlChangeDetection() {
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    history.pushState = function(...args) {
      originalPushState.apply(this, args);
      onUrlChange();
    };

    history.replaceState = function(...args) {
      originalReplaceState.apply(this, args);
      onUrlChange();
    };

    window.addEventListener('popstate', onUrlChange);

    setInterval(() => {
      if (window.location.href !== state.currentUrl) {
        onUrlChange();
      }
    }, 1000);
  }

  /**
   * URL 变化时重置状态并重新扫描
   */
  function onUrlChange() {
    const newUrl = window.location.href;
    if (newUrl === state.currentUrl) return;

    console.log('[步骤导航器] 检测到页面导航:', newUrl);
    state.currentUrl = newUrl;

    state.prompts = [];
    state.orphanSteps = [];
    state.lastProcessedMessageCount = 0;
    Object.values(state.headingRecognition.timerByPromptId).forEach(timer => clearTimeout(timer));
    state.headingRecognition.timerByPromptId = {};
    state.headingRecognition.lastTextByPromptId = {};
    state.headingApiInFlightByPromptId = {};

    if (typeof PromptCapture !== 'undefined') {
      PromptCapture.clear();
    }

    setTimeout(() => {
      scanExistingConversation();
    }, 800);
  }

  /**
   * 防抖扫描
   */
  let scanTimeout = null;
  function debouncedScan() {
    if (scanTimeout) {
      clearTimeout(scanTimeout);
    }
    
    scanTimeout = setTimeout(() => {
      const now = Date.now();
      if (now - state.lastUpdateTime >= state.updateDebounceMs) {
        state.lastUpdateTime = now;
        scanStepsForLatestPrompt();
      }
    }, state.updateDebounceMs);
  }

  /**
   * 设置消息监听器
   */
  function setupMessageListener() {
    if (!isRuntimeAvailable()) return;
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      switch (message.type) {
        case 'GET_STEPS':
          sendResponse(serializeForMessage(state.prompts, state.orphanSteps));
          break;
          
        case 'SCROLL_TO_STEP':
          scrollToStep(message.stepId);
          sendResponse({ success: true });
          break;
        
        case 'SCROLL_TO_PROMPT':
          scrollToPrompt(message.promptId);
          sendResponse({ success: true });
          break;
          
        case 'UPDATE_STEP_STATUS':
          updateStepStatus(message.stepId, message.status);
          sendResponse({ success: true });
          break;
          
        case 'UPDATE_PROMPT_STATUS':
          updatePromptStatus(message.promptId, message.collapsed);
          sendResponse({ success: true });
          break;
          
        case 'HIGHLIGHT_STEP':
          highlightStep(message.stepId, message.highlight);
          sendResponse({ success: true });
          break;
          
        case 'REFRESH_STEPS':
          state.prompts = [];
          state.orphanSteps = [];
          if (typeof PromptCapture !== 'undefined') {
            PromptCapture.clear();
          }
          scanExistingConversation();
          sendResponse(serializeForMessage(state.prompts, state.orphanSteps));
          break;

        case 'GET_PAGE_KNOWLEDGE':
          sendResponse(buildPageKnowledgePayload());
          break;

        case 'ADD_HIGHLIGHT':
          if (message.text) {
            state.highlights.push({
              id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              text: String(message.text).trim(),
              timestamp: new Date().toISOString(),
              url: window.location.href
            });
            saveToStorage();
          }
          sendResponse({ success: true, count: state.highlights.length });
          break;

        case 'GET_HIGHLIGHTS':
          sendResponse({ highlights: state.highlights });
          break;

        case 'REMOVE_HIGHLIGHT':
          state.highlights = state.highlights.filter(h => h.id !== message.highlightId);
          saveToStorage();
          sendResponse({ success: true, count: state.highlights.length });
          break;

        case 'CLEAR_HIGHLIGHTS':
          state.highlights = [];
          saveToStorage();
          sendResponse({ success: true });
          break;
      }
      
      return true;
    });
  }

  /**
   * 序列化数据（去掉不可克隆的 DOM element 引用）
   */
  function serializeForMessage(prompts, orphanSteps) {
    const serializeStep = (s) => ({
      id: s.id,
      number: s.number,
      title: s.title,
      fullText: s.fullText,
      aiMessageIndex: typeof s.aiMessageIndex === 'number' ? s.aiMessageIndex : -1,
      headingSource: s.headingSource || 'rule',
      status: s.status || 'pending',
      subSteps: (s.subSteps || []).map(sub => ({
        id: sub.id,
        number: sub.number,
        title: sub.title,
        fullText: sub.fullText,
        aiMessageIndex: typeof sub.aiMessageIndex === 'number' ? sub.aiMessageIndex : -1,
        headingSource: sub.headingSource || 'rule',
        status: sub.status || 'pending',
      })),
    });

    return {
      prompts: (prompts || []).map(p => ({
        id: p.id,
        type: p.type,
        content: p.content,
        title: p.title,
        titleSource: p.titleSource || 'raw',
        timestamp: p.timestamp,
        status: p.status,
        aiHeadingStatus: p.aiHeadingStatus || 'idle',
        aiHeadingError: p.aiHeadingError || '',
        aiMessageIndex: typeof p.aiMessageIndex === 'number' ? p.aiMessageIndex : -1,
        collapsed: p.collapsed,
        children: (p.children || []).map(serializeStep),
      })),
      orphanSteps: (orphanSteps || []).map(serializeStep),
    };
  }

  function buildPageKnowledgePayload() {
    const config = getPlatformConfig();
    const { aiMessages, userMessages } = getConversationMessages(config);

    const normalizeLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();
    const aiTexts = aiMessages
      .map((el) => normalizeLine(el.textContent || ''))
      .filter(Boolean)
      .filter((text, index, arr) => arr.indexOf(text) === index);
    const userTexts = userMessages
      .map((el) => normalizeLine(el.textContent || ''))
      .filter(Boolean)
      .filter((text, index, arr) => arr.indexOf(text) === index);

    const prompts = (state.prompts || []).map((prompt) => ({
      id: prompt.id,
      title: prompt.title || '',
      content: prompt.content || '',
      titleSource: prompt.titleSource || 'raw',
      aiHeadingStatus: prompt.aiHeadingStatus || 'idle',
      steps: (prompt.children || []).map((step) => ({
        title: step.title || '',
        fullText: step.fullText || '',
        status: step.status || 'pending',
        source: step.headingSource || 'rule'
      }))
    }));

    const conversationText = [
      '## 用户问题',
      ...userTexts.map((text, idx) => `${idx + 1}. ${text}`),
      '',
      '## AI 回答',
      ...aiTexts.map((text, idx) => `${idx + 1}. ${text}`)
    ].join('\n').slice(0, 50000);

    return {
      pageTitle: document.title || '',
      pageUrl: window.location.href,
      capturedAt: new Date().toISOString(),
      promptCount: prompts.length,
      aiMessageCount: aiTexts.length,
      prompts,
      conversationText,
      highlights: (state.highlights || []).map(h => ({
        id: h.id,
        text: h.text,
        timestamp: h.timestamp
      }))
    };
  }

  /**
   * 通知 sidebar 更新
   */
  function notifySidebar() {
    if (!isRuntimeAvailable()) return;
    const data = serializeForMessage(state.prompts, state.orphanSteps);
    try {
      chrome.runtime.sendMessage({
        type: 'STEPS_UPDATED',
        ...data,
        url: window.location.href,
        conversationId: getConversationId()
      }).catch(() => {});
    } catch {
      // 扩展重载后旧 content context 可能失效，忽略即可
    }
  }

  /**
   * 获取对话 ID
   */
  function getConversationId() {
    const urlMatch = window.location.pathname.match(/\/c\/([a-zA-Z0-9-]+)/);
    if (urlMatch) return urlMatch[1];
    
    const hashMatch = window.location.hash.match(/#([a-zA-Z0-9-]+)/);
    if (hashMatch) return hashMatch[1];
    
    return btoa(window.location.href).substring(0, 20);
  }

  /**
   * 滚动到 Prompt
   */
  function scrollToPrompt(promptId) {
    const prompt = state.prompts.find(p => p.id === promptId);
    const targetElement = resolvePromptElement(prompt);
    if (!targetElement) {
      console.warn('[步骤导航器] 未找到 Prompt 元素:', promptId);
      return;
    }

    targetElement.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    });

    // 高亮效果
    targetElement.classList.add('step-navigator-highlight');
    setTimeout(() => {
      targetElement.classList.remove('step-navigator-highlight');
    }, 2000);
  }

  function resolvePromptElement(prompt) {
    if (!prompt) return null;
    if (prompt.answerElement && document.contains(prompt.answerElement)) {
      return prompt.answerElement;
    }
    if (prompt.element && document.contains(prompt.element)) {
      return prompt.element;
    }

    const config = getPlatformConfig();
    const { userMessages, aiMessages } = getConversationMessages(config);
    const promptIndex = state.prompts.findIndex((p) => p.id === prompt.id);
    if (typeof prompt.aiMessageIndex === 'number' && prompt.aiMessageIndex >= 0) {
      const byAiIndex = aiMessages[Math.min(prompt.aiMessageIndex, aiMessages.length - 1)] || null;
      if (byAiIndex) {
        prompt.answerElement = byAiIndex;
        return byAiIndex;
      }
    }
    if (promptIndex < 0) return null;

    // 优先使用同序号用户消息；没有用户消息时退化到 AI 消息
    const fallback = userMessages[promptIndex] || aiMessages[promptIndex] || aiMessages[aiMessages.length - 1] || null;
    if (!fallback) {
      const target = normalizeTextForMatch(prompt.title || prompt.content);
      if (target) {
        const matchedUser = userMessages.find((el) => normalizeTextForMatch(el.textContent).includes(target));
        if (matchedUser) {
          prompt.element = matchedUser;
          return matchedUser;
        }
      }
    }
    if (fallback) {
      prompt.element = fallback;
      if (aiMessages.includes(fallback)) {
        prompt.answerElement = fallback;
      }
    }
    return fallback;
  }

  /**
   * 滚动到步骤
   */
  function scrollToStep(stepId) {
    let step = null;
    let ownerPrompt = null;
    
    // 在所有 prompts 中查找
    for (const prompt of state.prompts) {
      step = prompt.children?.find(s => s.id === stepId);
      if (step) {
        ownerPrompt = prompt;
        break;
      }
      
      // 检查子步骤
      for (const child of (prompt.children || [])) {
        step = child.subSteps?.find(s => s.id === stepId);
        if (step) {
          ownerPrompt = prompt;
          break;
        }
      }
      if (step) break;
    }
    
    // 在孤立步骤中查找
    if (!step) {
      step = state.orphanSteps.find(s => s.id === stepId);
    }

    if (step?.element && !document.contains(step.element)) {
      step.element = null;
    }
    if (!step?.element) {
      const resolvedElement = resolveStepElement(ownerPrompt, step);
      if (resolvedElement) {
        step.element = resolvedElement;
      }
    }

    if (!step?.element) {
      console.warn('[步骤导航器] 未找到步骤元素:', stepId);
      return;
    }

    const anchorElement = findTextAnchorInElement(step.element, step.title || step.fullText) || step.element;
    anchorElement.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    });

    highlightElement(anchorElement, true);
    setTimeout(() => highlightElement(anchorElement, false), 2000);
  }

  function resolveStepElement(prompt, step) {
    const config = getPlatformConfig();
    const { aiMessages } = getConversationMessages(config);
    if (!aiMessages.length) return null;

    const byTextFirst = findStepElementByText(aiMessages, prompt, step);
    if (byTextFirst) {
      return byTextFirst;
    }

    if (typeof step?.aiMessageIndex === 'number' && step.aiMessageIndex >= 0) {
      return aiMessages[Math.min(step.aiMessageIndex, aiMessages.length - 1)] || aiMessages[aiMessages.length - 1];
    }

    if (typeof prompt?.aiMessageIndex === 'number' && prompt.aiMessageIndex >= 0) {
      return aiMessages[Math.min(prompt.aiMessageIndex, aiMessages.length - 1)] || aiMessages[aiMessages.length - 1];
    }

    if (!prompt?.id) {
      return aiMessages[aiMessages.length - 1];
    }

    const promptIndex = state.prompts.findIndex((p) => p.id === prompt.id);
    if (promptIndex < 0) {
      return aiMessages[aiMessages.length - 1];
    }

    return aiMessages[Math.min(promptIndex, aiMessages.length - 1)] || aiMessages[aiMessages.length - 1];
  }

  function findStepElementByText(aiMessages, prompt, step) {
    const titleKey = normalizeTextForMatch(step?.title || step?.fullText);
    const promptKey = normalizeTextForMatch(prompt?.content || prompt?.title);
    if (!titleKey && !promptKey) return null;

    const ranked = [];
    aiMessages.forEach((el, index) => {
      const textKey = normalizeTextForMatch(el?.textContent || '');
      if (!textKey) return;
      let score = 0;
      if (titleKey && textKey.includes(titleKey)) score += 10;
      if (promptKey && textKey.includes(promptKey.slice(0, 24))) score += 4;
      if (score > 0) {
        if (typeof prompt?.aiMessageIndex === 'number' && prompt.aiMessageIndex >= 0) {
          score -= Math.min(3, Math.abs(index - prompt.aiMessageIndex));
        }
        ranked.push({ el, score });
      }
    });

    ranked.sort((a, b) => b.score - a.score);
    return ranked[0]?.el || null;
  }

  function findTextAnchorInElement(rootElement, targetText) {
    if (!rootElement) return null;
    const key = normalizeTextForMatch(targetText);
    if (!key) return null;

    const candidateSelectors = [
      'h1, h2, h3, h4, h5, h6',
      'li',
      'p',
      'div'
    ];

    for (const selector of candidateSelectors) {
      const nodes = selector === 'div'
        ? rootElement.querySelectorAll(selector)
        : rootElement.querySelectorAll(selector);
      for (const node of nodes) {
        const textKey = normalizeTextForMatch(node.textContent || '');
        if (!textKey) continue;
        if (textKey.includes(key) || key.includes(textKey)) {
          return node;
        }
      }
    }

    return null;
  }

  function highlightElement(element, highlight) {
    if (!element) return;
    if (highlight) {
      element.classList.add('step-navigator-highlight');
    } else {
      element.classList.remove('step-navigator-highlight');
    }
  }

  /**
   * 更新步骤状态
   */
  function updateStepStatus(stepId, status) {
    // 在所有地方查找并更新
    for (const prompt of state.prompts) {
      const step = prompt.children?.find(s => s.id === stepId);
      if (step) {
        step.status = status;
        break;
      }
      
      for (const child of (prompt.children || [])) {
        const subStep = child.subSteps?.find(s => s.id === stepId);
        if (subStep) {
          subStep.status = status;
          break;
        }
      }
    }
    
    saveToStorage();
    notifySidebar();
  }

  /**
   * 更新 Prompt 折叠状态
   */
  function updatePromptStatus(promptId, collapsed) {
    const prompt = state.prompts.find(p => p.id === promptId);
    if (prompt) {
      prompt.collapsed = collapsed;
    }
  }

  /**
   * 高亮步骤
   */
  function highlightStep(stepId, highlight) {
    let step = null;
    
    for (const prompt of state.prompts) {
      step = prompt.children?.find(s => s.id === stepId);
      if (step) break;
    }

    if (!step?.element) return;

    if (highlight) {
      step.element.classList.add('step-navigator-highlight');
    } else {
      step.element.classList.remove('step-navigator-highlight');
    }
  }

  /**
   * 注入高亮样式
   */
  function injectHighlightStyles() {
    if (document.getElementById('step-navigator-styles')) return;

    const style = document.createElement('style');
    style.id = 'step-navigator-styles';
    style.textContent = `
      .step-navigator-highlight {
        background-color: rgba(255, 235, 59, 0.3) !important;
        outline: 2px solid #FFC107 !important;
        outline-offset: 2px;
        border-radius: 4px;
        transition: all 0.3s ease;
        animation: step-highlight-pulse 1s ease-in-out;
      }
      
      @keyframes step-highlight-pulse {
        0% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0.4); }
        50% { box-shadow: 0 0 0 10px rgba(255, 193, 7, 0); }
        100% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0); }
      }
    `;
    document.head.appendChild(style);
  }

  async function loadRuntimeSettings() {
    try {
      const result = await chrome.storage.local.get(['settings']);
      state.settings = { ...state.settings, ...(result?.settings || {}) };
    } catch (error) {
      console.warn('[步骤导航器] 加载设置失败，使用默认配置');
    }
  }

  function setupSettingsListener() {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes.settings?.newValue) return;
      state.settings = { ...state.settings, ...changes.settings.newValue };
    });
  }

  /**
   * 保存到 storage
   */
  function saveToStorage() {
    const conversationId = getConversationId();
    const data = state.prompts.map(p => ({
      id: p.id,
      title: p.title,
      collapsed: p.collapsed,
      children: p.children?.map(s => ({
        id: s.id,
        title: s.title,
        status: s.status
      }))
    }));

    const storeData = { [`prompts_${conversationId}`]: data };
    if (state.highlights.length > 0) {
      storeData[`highlights_${conversationId}`] = state.highlights;
    }
    chrome.storage.local.set(storeData).catch(console.error);
  }

  // 启动
  init();
})();
