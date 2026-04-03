/**
 * Sidebar JavaScript
 * 处理 Prompt + 步骤树的层级显示、状态管理和用户交互
 */

(function() {
  'use strict';

  // 状态
  const state = {
    prompts: [],      // Prompt 列表（包含子步骤）
    orphanSteps: [],  // 无归属的步骤
    searchQuery: '',
    settings: {
      autoDetect: true,
      highlightDuration: 2000,
      theme: 'auto',
      showOverview: false,
      titleSummaryEnabled: false,
      enableContentHeadingDetection: false,
      titleSummaryModel: 'gpt-4o-mini',
      titleSummaryApiUrl: 'https://api.openai.com/v1/chat/completions',
      titleSummaryApiKey: '',
      obsidianVault: '',
      obsidianFolder: 'AI知识整理'
    }
  };

  // DOM 元素
  const elements = {};

  function isRuntimeAvailable() {
    return typeof chrome !== 'undefined' && !!chrome.runtime?.id;
  }

  function isConnectionError(error) {
    const text = String(error?.message || error || '');
    return text.includes('Receiving end does not exist') || text.includes('Could not establish connection');
  }

  function isContextInvalidatedError(error) {
    const text = String(error?.message || error || '');
    return text.includes('Extension context invalidated');
  }

  function handleMessagingError(error, actionLabel) {
    if (isContextInvalidatedError(error)) {
      showStatusMessage('扩展已更新，请关闭侧边栏后重新打开');
      return;
    }
    if (isConnectionError(error)) {
      showStatusMessage('页面连接中断，请刷新页面后重试');
      return;
    }
    console.error(`[Sidebar] ${actionLabel}失败:`, error);
  }

  async function sendToContent(payload) {
    if (!isRuntimeAvailable()) {
      throw new Error('Extension context invalidated');
    }
    return chrome.runtime.sendMessage({
      type: 'SEND_TO_CONTENT',
      payload
    });
  }

  /**
   * 初始化
   */
  function init() {
    cacheElements();
    bindEvents();
    loadSettings();
    requestSteps();
    setupMessageListener();
    setupAutoRefresh();
    
    console.log('[步骤导航器 Sidebar] 初始化完成');
  }

  /**
   * 缓存 DOM 元素
   */
  function cacheElements() {
    elements.stepsList = document.getElementById('stepsList');
    elements.emptyState = document.getElementById('emptyState');
    elements.totalSteps = document.getElementById('totalSteps');
    elements.completedSteps = document.getElementById('completedSteps');
    elements.progressPercent = document.getElementById('progressPercent');
    elements.progressFill = document.getElementById('progressFill');
    elements.statusIndicator = document.getElementById('statusIndicator');
    elements.settingsPanel = document.getElementById('settingsPanel');
    elements.searchInput = document.getElementById('searchInput');
    elements.overviewPanel = document.getElementById('overviewPanel');
    elements.toggleOverviewBtn = document.getElementById('toggleOverviewBtn');
    elements.testTitleSummaryBtn = document.getElementById('testTitleSummaryBtn');
    elements.testTitleSummaryResult = document.getElementById('testTitleSummaryResult');
    elements.loadModelsBtn = document.getElementById('loadModelsBtn');
    elements.loadModelsResult = document.getElementById('loadModelsResult');
    elements.exportTitlesBtn = document.getElementById('exportTitlesBtn');
    elements.organizeKnowledgeBtn = document.getElementById('organizeKnowledgeBtn');
    elements.runKnowledgeOrganizeBtn = document.getElementById('runKnowledgeOrganizeBtn');
    elements.knowledgeOrganizeResult = document.getElementById('knowledgeOrganizeResult');
    elements.highlightsPanel = document.getElementById('highlightsPanel');
    elements.highlightsList = document.getElementById('highlightsList');
    elements.highlightsCount = document.getElementById('highlightsCount');
    elements.clearHighlightsBtn = document.getElementById('clearHighlightsBtn');
  }

  /**
   * 绑定事件
   */
  function bindEvents() {
    document.getElementById('refreshBtn').addEventListener('click', () => {
      requestSteps(true);
      showStatusMessage('正在刷新...');
    });

    elements.toggleOverviewBtn.addEventListener('click', () => {
      state.settings.showOverview = !state.settings.showOverview;
      applyOverviewVisibility();
      saveSettings();
    });

    document.getElementById('settingsBtn').addEventListener('click', () => {
      elements.settingsPanel.classList.add('visible');
    });

    document.getElementById('closeSettingsBtn').addEventListener('click', () => {
      elements.settingsPanel.classList.remove('visible');
    });

    document.getElementById('autoDetect').addEventListener('change', (e) => {
      state.settings.autoDetect = e.target.checked;
      saveSettings();
    });

    document.getElementById('highlightDuration').addEventListener('change', (e) => {
      state.settings.highlightDuration = parseInt(e.target.value) || 2000;
      saveSettings();
    });

    document.getElementById('themeSelect').addEventListener('change', (e) => {
      state.settings.theme = e.target.value;
      applyTheme();
      saveSettings();
    });

    document.getElementById('titleSummaryEnabled').addEventListener('change', (e) => {
      state.settings.titleSummaryEnabled = e.target.checked;
      saveSettings();
      showStatusMessage('标题总结设置已保存');
    });

    document.getElementById('enableContentHeadingDetection').addEventListener('change', (e) => {
      state.settings.enableContentHeadingDetection = e.target.checked;
      saveSettings();
      requestSteps(true);
      showStatusMessage('内容识别设置已生效');
    });

    const titleSummaryModelInput = document.getElementById('titleSummaryModel');
    const saveTitleSummaryModel = () => {
      state.settings.titleSummaryModel = (titleSummaryModelInput.value || '').trim() || 'gpt-4o-mini';
      saveSettings();
    };
    titleSummaryModelInput.addEventListener('change', saveTitleSummaryModel);
    titleSummaryModelInput.addEventListener('input', saveTitleSummaryModel);

    document.getElementById('titleSummaryApiUrl').addEventListener('change', (e) => {
      state.settings.titleSummaryApiUrl = (e.target.value || '').trim();
      saveSettings();
    });

    document.getElementById('titleSummaryApiKey').addEventListener('change', (e) => {
      state.settings.titleSummaryApiKey = (e.target.value || '').trim();
      saveSettings();
    });

    elements.searchInput.addEventListener('input', (e) => {
      state.searchQuery = (e.target.value || '').trim().toLowerCase();
      renderList();
    });

    elements.testTitleSummaryBtn.addEventListener('click', () => {
      testTitleSummaryConfig();
    });

    elements.loadModelsBtn.addEventListener('click', () => {
      loadAvailableModels();
    });

    if (elements.exportTitlesBtn) {
      elements.exportTitlesBtn.addEventListener('click', () => {
        exportCurrentTitles();
      });
    }

    if (elements.organizeKnowledgeBtn) {
      elements.organizeKnowledgeBtn.addEventListener('click', () => {
        runKnowledgeOrganize();
      });
    }

    if (elements.runKnowledgeOrganizeBtn) {
      elements.runKnowledgeOrganizeBtn.addEventListener('click', () => {
        runKnowledgeOrganize();
      });
    }

    const obsidianVaultInput = document.getElementById('obsidianVault');
    if (obsidianVaultInput) {
      obsidianVaultInput.addEventListener('change', (e) => {
        state.settings.obsidianVault = (e.target.value || '').trim();
        saveSettings();
      });
    }

    const obsidianFolderInput = document.getElementById('obsidianFolder');
    if (obsidianFolderInput) {
      obsidianFolderInput.addEventListener('change', (e) => {
        state.settings.obsidianFolder = (e.target.value || '').trim() || 'AI知识整理';
        saveSettings();
      });
    }

    if (elements.clearHighlightsBtn) {
      elements.clearHighlightsBtn.addEventListener('click', async () => {
        try {
          await sendToContent({ type: 'CLEAR_HIGHLIGHTS' });
          renderHighlights([]);
          showStatusMessage('已清空重点记录');
        } catch {}
      });
    }
  }

  /**
   * 设置消息监听
   */
  function setupMessageListener() {
    if (!isRuntimeAvailable()) return;
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      switch (message.type) {
        case 'STEPS_FROM_CONTENT':
        case 'STEPS_UPDATED':
          updateData(message.prompts, message.orphanSteps);
          break;
          
        case 'TAB_READY':
        case 'TAB_CHANGED':
          _emptyRetryCount = 0;
          setTimeout(() => requestSteps(true), 300);
          break;

        case 'TAB_URL_CHANGED':
          _emptyRetryCount = 0;
          setTimeout(() => requestSteps(true), 600);
          break;

        case 'PROMPT_CAPTURED':
          _emptyRetryCount = 0;
          setTimeout(() => requestSteps(), 200);
          break;

        case 'HIGHLIGHT_ADDED':
          refreshHighlights();
          showStatusMessage('📌 已标记重点');
          break;
      }
    });
  }

  let _autoRefreshTimer = null;
  let _lastDataHash = '';
  let _lastTabUrl = '';
  let _emptyRetryCount = 0;

  function computeDataHash(prompts, orphanSteps) {
    const key = JSON.stringify({
      p: (prompts || []).map(p => ({
        id: p.id,
        t: p.title,
        ts: p.titleSource,
        sc: (p.steps || p.children || []).length,
        hs: p.aiHeadingStatus
      })),
      o: (orphanSteps || []).length
    });
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
    }
    return String(hash);
  }

  function setupAutoRefresh() {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        _emptyRetryCount = 0;
        requestSteps(true);
      }
    });

    window.addEventListener('focus', () => {
      requestSteps(true);
    });

    _autoRefreshTimer = setInterval(() => pollForChanges(), 2000);
  }

  async function pollForChanges() {
    if (document.hidden) return;
    try {
      const hasData = state.prompts.length > 0 || state.orphanSteps.length > 0;
      const needForce = !hasData && _emptyRetryCount < 5;
      const response = await sendToContent({
        type: needForce ? 'REFRESH_STEPS' : 'GET_STEPS'
      });
      if (!response?.prompts) return;

      if (needForce) _emptyRetryCount++;

      const newHash = computeDataHash(response.prompts, response.orphanSteps);
      if (newHash !== _lastDataHash) {
        _lastDataHash = newHash;
        updateData(response.prompts, response.orphanSteps);
      }
    } catch (_) {}
  }

  async function detectTabUrl() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'GET_CURRENT_TAB_URL' });
      return response?.url || '';
    } catch {
      return '';
    }
  }

  /**
   * 请求当前页面的数据
   */
  async function requestSteps(forceRefresh = false) {
    try {
      const response = await sendToContent({
        type: forceRefresh ? 'REFRESH_STEPS' : 'GET_STEPS'
      });
      
      if (response?.prompts) {
        updateData(response.prompts, response.orphanSteps);
        if (response.prompts.length > 0) _emptyRetryCount = 0;
      }
    } catch (error) {
      handleMessagingError(error, '请求数据');
    }
    refreshHighlights();
  }

  async function refreshHighlights() {
    try {
      const response = await sendToContent({ type: 'GET_HIGHLIGHTS' });
      renderHighlights(response?.highlights || []);
    } catch {}
  }

  function renderHighlights(highlights) {
    if (!elements.highlightsPanel || !elements.highlightsList) return;
    const count = highlights.length;
    if (elements.highlightsCount) elements.highlightsCount.textContent = count;

    if (count === 0) {
      elements.highlightsPanel.style.display = 'none';
      return;
    }
    elements.highlightsPanel.style.display = '';

    elements.highlightsList.innerHTML = highlights.map(h => {
      const preview = escapeHtml(h.text.length > 120 ? h.text.slice(0, 120) + '...' : h.text);
      const time = new Date(h.timestamp).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      return `<li class="highlight-item" data-id="${h.id}">
        <div class="highlight-text">${preview}</div>
        <div class="highlight-meta">
          <span class="highlight-time">${time}</span>
          <button class="highlight-remove" data-id="${h.id}" title="删除">×</button>
        </div>
      </li>`;
    }).join('');

    elements.highlightsList.querySelectorAll('.highlight-remove').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        try {
          await sendToContent({ type: 'REMOVE_HIGHLIGHT', highlightId: id });
          refreshHighlights();
        } catch {}
      });
    });
  }

  /**
   * 更新数据
   */
  function updateData(prompts, orphanSteps) {
    state.prompts = prompts || [];
    state.orphanSteps = orphanSteps || [];
    _lastDataHash = computeDataHash(prompts, orphanSteps);
    
    renderList();
    updateStats();
    showStatusMessage('已更新');
  }

  /**
   * 渲染列表
   */
  function renderList() {
    const { prompts, orphanSteps, searchQuery } = state;
    const { filteredPrompts, filteredOrphans } = filterDataByQuery(prompts, orphanSteps, searchQuery);
    
    // 显示/隐藏空状态
    if (filteredPrompts.length === 0 && filteredOrphans.length === 0) {
      elements.emptyState.style.display = 'flex';
      elements.stepsList.style.display = 'none';
      return;
    }
    
    elements.emptyState.style.display = 'none';
    elements.stepsList.style.display = 'flex';
    
    // 生成 HTML
    let html = '';
    
    // 渲染 Prompts
    filteredPrompts.forEach((prompt) => {
      const hasSteps = prompt.children && prompt.children.length > 0;
      const isCollapsed = prompt.collapsed;
      const statusMeta = getPromptStatusMeta(prompt);
      
      html += `
        <li class="prompt-item ${isCollapsed ? 'collapsed' : 'expanded'}" data-prompt-id="${prompt.id}">
          <div class="prompt-header">
            <button class="prompt-toggle ${hasSteps ? '' : 'hidden'}" aria-label="展开/折叠">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="9 18 15 12 9 6"></polyline>
              </svg>
            </button>
            <span class="prompt-title" title="${escapeHtml(prompt.content || prompt.title)}">${escapeHtml(prompt.title)}</span>
            ${statusMeta ? `<span class="prompt-status ${statusMeta.className}" title="${escapeHtml(statusMeta.tip)}">${escapeHtml(statusMeta.text)}</span>` : ''}
            <span class="prompt-badge">${prompt.children?.length || 0}</span>
          </div>
          ${hasSteps ? renderSteps(prompt.children, prompt.id) : ''}
        </li>
      `;
    });
    
    // 渲染孤立步骤
    if (filteredOrphans.length > 0) {
      html += `
        <li class="prompt-item expanded" data-prompt-id="orphan">
          <div class="prompt-header orphan">
            <span class="prompt-title">其他步骤</span>
            <span class="prompt-badge">${filteredOrphans.length}</span>
          </div>
          ${renderSteps(filteredOrphans, 'orphan')}
        </li>
      `;
    }
    
    elements.stepsList.innerHTML = html;
    bindListEvents();
  }

  /**
   * 渲染步骤列表
   */
  function renderSteps(steps, parentId) {
    if (!steps || steps.length === 0) return '';
    
    let html = `<ul class="steps-list">`;
    
    steps.forEach((step, index) => {
      const hasSubSteps = step.subSteps && step.subSteps.length > 0;
      const sourceMeta = getStepSourceMeta(step);
      
      html += `
        <li class="step-item" data-step-id="${step.id}" data-status="${step.status || 'pending'}">
          <div class="step-header">
            <button class="step-toggle ${hasSubSteps ? '' : 'hidden'}" aria-label="展开/折叠">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="9 18 15 12 9 6"></polyline>
              </svg>
            </button>
            <span class="step-title" title="${escapeHtml(step.fullText || step.title)}">${escapeHtml(step.title)}</span>
            ${sourceMeta ? `<span class="step-source-badge ${sourceMeta.className}" title="${escapeHtml(sourceMeta.tip)}">${escapeHtml(sourceMeta.text)}</span>` : ''}
            <div class="step-actions">
              <button class="status-btn" data-status="pending" title="待尝试">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
              </button>
              <button class="status-btn" data-status="in_progress" title="尝试中">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path></svg>
              </button>
              <button class="status-btn" data-status="completed" title="已完成">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
              </button>
              <button class="status-btn" data-status="failed" title="失败">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>
          ${hasSubSteps ? renderSubSteps(step.subSteps) : ''}
        </li>
      `;
    });
    
    html += `</ul>`;
    return html;
  }

  /**
   * 按搜索词过滤 Prompt 与步骤
   */
  function filterDataByQuery(prompts, orphanSteps, searchQuery) {
    if (!searchQuery) {
      return {
        filteredPrompts: prompts || [],
        filteredOrphans: orphanSteps || []
      };
    }

    const query = searchQuery.toLowerCase();
    const filteredPrompts = (prompts || []).map((prompt) => {
      const promptText = `${prompt.title || ''} ${prompt.content || ''}`.toLowerCase();
      const promptMatched = promptText.includes(query);
      const filteredChildren = filterSteps(prompt.children || [], query, promptMatched);

      if (promptMatched || filteredChildren.length > 0) {
        return {
          ...prompt,
          children: filteredChildren
        };
      }

      return null;
    }).filter(Boolean);

    const filteredOrphans = filterSteps(orphanSteps || [], query, false);

    return { filteredPrompts, filteredOrphans };
  }

  function filterSteps(steps, query, keepAllIfParentMatched) {
    return (steps || []).map((step) => {
      const stepText = `${step.title || ''} ${step.fullText || ''}`.toLowerCase();
      const stepMatched = keepAllIfParentMatched || stepText.includes(query);
      const filteredSubSteps = (step.subSteps || []).filter((sub) => {
        const subText = `${sub.title || ''} ${sub.fullText || ''}`.toLowerCase();
        return stepMatched || subText.includes(query);
      });

      if (stepMatched || filteredSubSteps.length > 0) {
        return {
          ...step,
          subSteps: stepMatched ? (step.subSteps || []) : filteredSubSteps
        };
      }

      return null;
    }).filter(Boolean);
  }

  function getPromptStatusMeta(prompt) {
    if (!prompt || prompt.type !== 'prompt') return null;
    if (prompt.titleSource === 'ai') {
      return {
        className: 'status-ai-title',
        text: 'AI标题',
        tip: '当前标题由 AI 生成'
      };
    }

    if (!state.settings.enableContentHeadingDetection) {
      return {
        className: 'status-raw',
        text: '原始',
        tip: '当前使用原始标题，未开启 AI 导航识别'
      };
    }

    switch (prompt.aiHeadingStatus) {
      case 'parsing':
        return {
          className: 'status-parsing',
          text: 'AI解析中',
          tip: 'AI 正在提取一级标题，请稍候'
        };
      case 'success':
        return {
          className: 'status-success',
          text: 'AI已解析',
          tip: 'AI 已提取一级标题'
        };
      case 'empty':
        return {
          className: 'status-empty',
          text: '无一级标题',
          tip: prompt.aiHeadingError || 'AI 未提取到一级标题'
        };
      case 'error':
        return {
          className: 'status-error',
          text: 'AI失败',
          tip: prompt.aiHeadingError || 'AI 解析失败'
        };
      default:
        return {
          className: 'status-wait',
          text: '待AI解析',
          tip: '将等待回答完成后再调用 AI 解析'
        };
    }
  }

  function getStepSourceMeta(step) {
    const source = String(step?.headingSource || 'rule').toLowerCase();
    if (source === 'ai') {
      return {
        className: 'source-ai',
        text: 'AI',
        tip: '该一级标题由 AI 识别生成'
      };
    }
    return {
      className: 'source-rule',
      text: '规则',
      tip: '该一级标题由规则匹配识别'
    };
  }

  /**
   * 渲染子步骤
   */
  function renderSubSteps(subSteps) {
    if (!subSteps || subSteps.length === 0) return '';
    
    let html = `<ul class="substeps-list">`;
    
    subSteps.forEach((sub, index) => {
      html += `
        <li class="substep-item" data-step-id="${sub.id}" data-status="${sub.status || 'pending'}">
          <span class="substep-title">${escapeHtml(sub.title)}</span>
          <div class="step-actions">
            <button class="status-btn small" data-status="completed" title="已完成">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
            </button>
            <button class="status-btn small" data-status="failed" title="失败">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>
        </li>
      `;
    });
    
    html += `</ul>`;
    return html;
  }

  /**
   * 绑定列表事件
   */
  function bindListEvents() {
    // Prompt 折叠/展开
    elements.stepsList.querySelectorAll('.prompt-toggle').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const promptItem = e.target.closest('.prompt-item');
        const isCollapsed = promptItem.classList.toggle('collapsed');
        promptItem.classList.toggle('expanded', !isCollapsed);
        btn.classList.toggle('rotated', !isCollapsed);
        
        // 通知 content script
        const promptId = promptItem.dataset.promptId;
        updatePromptCollapsed(promptId, isCollapsed);
      });
    });

    // Prompt 标题点击跳转
    elements.stepsList.querySelectorAll('.prompt-title').forEach(el => {
      el.addEventListener('click', (e) => {
        const promptItem = e.target.closest('.prompt-item');
        if (promptItem) {
          scrollToPrompt(promptItem.dataset.promptId);
        }
      });
    });

    // 步骤标题点击跳转
    elements.stepsList.querySelectorAll('.step-title, .substep-title').forEach(el => {
      el.addEventListener('click', (e) => {
        const stepItem = e.target.closest('[data-step-id]');
        if (stepItem) {
          scrollToStep(stepItem.dataset.stepId);
        }
      });
    });

    // 步骤展开/折叠
    elements.stepsList.querySelectorAll('.step-toggle').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const stepItem = e.target.closest('.step-item');
        stepItem.classList.toggle('expanded');
        btn.classList.toggle('rotated');
      });
    });

    // 状态按钮
    elements.stepsList.querySelectorAll('.status-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const stepItem = e.target.closest('[data-step-id]');
        const newStatus = btn.dataset.status;
        
        if (stepItem) {
          updateStepStatus(stepItem.dataset.stepId, newStatus);
          stepItem.dataset.status = newStatus;
        }
      });
    });

    // 悬停高亮
    elements.stepsList.querySelectorAll('.step-item, .substep-item').forEach(item => {
      item.addEventListener('mouseenter', () => {
        highlightStep(item.dataset.stepId, true);
      });
      
      item.addEventListener('mouseleave', () => {
        highlightStep(item.dataset.stepId, false);
      });
    });
  }

  /**
   * 滚动到 Prompt
   */
  async function scrollToPrompt(promptId) {
    try {
      await sendToContent({
        type: 'SCROLL_TO_PROMPT',
        promptId: promptId
      });
    } catch (error) {
      handleMessagingError(error, '跳转');
    }
  }

  /**
   * 滚动到步骤
   */
  async function scrollToStep(stepId) {
    try {
      await sendToContent({
        type: 'SCROLL_TO_STEP',
        stepId: stepId
      });
    } catch (error) {
      handleMessagingError(error, '跳转');
    }
  }

  /**
   * 更新步骤状态
   */
  async function updateStepStatus(stepId, status) {
    // 更新本地状态
    for (const prompt of state.prompts) {
      const step = prompt.children?.find(s => s.id === stepId);
      if (step) {
        step.status = status;
        break;
      }
    }
    
    updateStats();
    
    try {
      await sendToContent({
        type: 'UPDATE_STEP_STATUS',
        stepId: stepId,
        status: status
      });
    } catch (error) {
      handleMessagingError(error, '更新状态');
    }
  }

  /**
   * 更新 Prompt 折叠状态
   */
  async function updatePromptCollapsed(promptId, collapsed) {
    try {
      await sendToContent({
        type: 'UPDATE_PROMPT_STATUS',
        promptId: promptId,
        collapsed: collapsed
      });
    } catch (error) {
      // 忽略
    }
  }

  /**
   * 高亮步骤
   */
  async function highlightStep(stepId, highlight) {
    try {
      await sendToContent({
        type: 'HIGHLIGHT_STEP',
        stepId: stepId,
        highlight: highlight
      });
    } catch (error) {
      // 忽略
    }
  }

  /**
   * 更新统计
   */
  function updateStats() {
    let total = 0;
    let completed = 0;
    
    state.prompts.forEach(prompt => {
      if (prompt.children) {
        prompt.children.forEach(step => {
          total++;
          if (step.status === 'completed') completed++;
          
          if (step.subSteps) {
            step.subSteps.forEach(sub => {
              total++;
              if (sub.status === 'completed') completed++;
            });
          }
        });
      }
    });
    
    state.orphanSteps.forEach(step => {
      total++;
      if (step.status === 'completed') completed++;
    });
    
    elements.totalSteps.textContent = total;
    elements.completedSteps.textContent = completed;
    
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
    elements.progressPercent.textContent = `${percent}%`;
    elements.progressFill.style.width = `${percent}%`;
  }

  /**
   * 显示状态消息
   */
  function showStatusMessage(message) {
    const statusText = elements.statusIndicator.querySelector('.status-text');
    statusText.textContent = message;
    
    elements.statusIndicator.classList.add('active');
    setTimeout(() => {
      elements.statusIndicator.classList.remove('active');
      statusText.textContent = '实时监听中';
    }, 2000);
  }

  /**
   * 加载设置
   */
  async function loadSettings() {
    try {
      const result = await chrome.storage.local.get(['settings']);
      if (result.settings) {
        state.settings = { ...state.settings, ...result.settings };
        
        document.getElementById('autoDetect').checked = state.settings.autoDetect;
        document.getElementById('highlightDuration').value = state.settings.highlightDuration;
        document.getElementById('themeSelect').value = state.settings.theme;
        document.getElementById('titleSummaryEnabled').checked = !!state.settings.titleSummaryEnabled;
        document.getElementById('enableContentHeadingDetection').checked = !!state.settings.enableContentHeadingDetection;
        setModelOptions([state.settings.titleSummaryModel || 'gpt-4o-mini'], state.settings.titleSummaryModel || 'gpt-4o-mini');
        document.getElementById('titleSummaryApiUrl').value = state.settings.titleSummaryApiUrl || '';
        document.getElementById('titleSummaryApiKey').value = state.settings.titleSummaryApiKey || '';
        const obsidianVaultInput = document.getElementById('obsidianVault');
        const obsidianFolderInput = document.getElementById('obsidianFolder');
        if (obsidianVaultInput) {
          obsidianVaultInput.value = state.settings.obsidianVault || '';
        }
        if (obsidianFolderInput) {
          obsidianFolderInput.value = state.settings.obsidianFolder || 'AI知识整理';
        }
        
      }
      applyTheme();
      applyOverviewVisibility();
    } catch (error) {
      console.error('[Sidebar] 加载设置失败:', error);
    }
  }

  /**
   * 保存设置
   */
  async function saveSettings() {
    try {
      await chrome.storage.local.set({ settings: state.settings });
    } catch (error) {
      console.error('[Sidebar] 保存设置失败:', error);
    }
  }

  /**
   * 应用主题
   */
  function applyTheme() {
    const { theme } = state.settings;
    
    document.documentElement.classList.remove('theme-light', 'theme-dark');
    
    if (theme === 'light') {
      document.documentElement.classList.add('theme-light');
    } else if (theme === 'dark') {
      document.documentElement.classList.add('theme-dark');
    }
  }

  function applyOverviewVisibility() {
    if (state.settings.showOverview) {
      elements.overviewPanel.classList.remove('collapsed');
      elements.toggleOverviewBtn.title = '隐藏概览';
    } else {
      elements.overviewPanel.classList.add('collapsed');
      elements.toggleOverviewBtn.title = '显示概览';
    }
  }

  async function testTitleSummaryConfig() {
    const apiUrl = normalizeChatCompletionsEndpoint((state.settings.titleSummaryApiUrl || '').trim());
    const apiKey = (state.settings.titleSummaryApiKey || '').trim();
    const model = (state.settings.titleSummaryModel || '').trim();

    if (!apiUrl || !apiKey || !model) {
      setTestResult('请先填写 API 地址/Key/模型', 'error');
      return;
    }

    elements.testTitleSummaryBtn.disabled = true;
    setTestResult('检测中...', '');

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 8,
          messages: [
            { role: 'system', content: '你是测试助手' },
            { role: 'user', content: '返回“ok”' }
          ]
        }),
        signal: controller.signal
      }).finally(() => clearTimeout(timeout));

      const data = await response.json().catch(() => ({}));
      const errMsg = getBusinessErrorMessage(data);
      const assistantText = extractAssistantText(data);
      if (response.ok && !errMsg && assistantText) {
        setTestResult('检测成功', 'success');
      } else {
        const finalErr = errMsg || data?.error?.message || `HTTP ${response.status}`;
        setTestResult(`失败: ${finalErr}`, 'error');
      }
    } catch (error) {
      const message = error?.name === 'AbortError' ? '请求超时' : (error?.message || '网络异常');
      setTestResult(`失败: ${message}`, 'error');
    } finally {
      elements.testTitleSummaryBtn.disabled = false;
    }
  }

  function setTestResult(text, status) {
    elements.testTitleSummaryResult.textContent = text;
    elements.testTitleSummaryResult.classList.remove('success', 'error');
    if (status) {
      elements.testTitleSummaryResult.classList.add(status);
    }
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

  function getBusinessErrorMessage(data) {
    if (!data || typeof data !== 'object') return '';
    if (data?.error?.message) return String(data.error.message);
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

  function extractAssistantText(data) {
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content.trim();
    if (Array.isArray(content)) {
      return content
        .map(item => (typeof item === 'string' ? item : item?.text || ''))
        .join('\n')
        .trim();
    }
    return String(data?.output_text || data?.text || '').trim();
  }

  async function loadAvailableModels() {
    const apiUrl = (state.settings.titleSummaryApiUrl || '').trim();
    const apiKey = (state.settings.titleSummaryApiKey || '').trim();

    if (!apiUrl || !apiKey) {
      setLoadModelsResult('请先填写 API 地址和 Key', 'error');
      return;
    }

    elements.loadModelsBtn.disabled = true;
    setLoadModelsResult('加载中...', '');

    try {
      const modelsUrl = buildModelsEndpoint(apiUrl);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);

      const response = await fetch(modelsUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`
        },
        signal: controller.signal
      }).finally(() => clearTimeout(timeout));

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errMsg = data?.error?.message || `HTTP ${response.status}`;
        setLoadModelsResult(`失败: ${errMsg}`, 'error');
        return;
      }

      const modelIds = (data?.data || [])
        .map(item => item?.id)
        .filter(Boolean)
        .filter(isLikelyChatModel)
        .sort((a, b) => a.localeCompare(b, 'en'));

      if (modelIds.length === 0) {
        setLoadModelsResult('未获取到可用聊天模型', 'error');
        return;
      }

      const selectedModel = state.settings.titleSummaryModel || modelIds[0];
      setModelOptions(modelIds, selectedModel);
      state.settings.titleSummaryModel = (document.getElementById('titleSummaryModel').value || '').trim() || modelIds[0];
      saveSettings();
      setLoadModelsResult(`已加载 ${modelIds.length} 个模型`, 'success');
    } catch (error) {
      const message = error?.name === 'AbortError' ? '请求超时' : (error?.message || '网络异常');
      setLoadModelsResult(`失败: ${message}`, 'error');
    } finally {
      elements.loadModelsBtn.disabled = false;
    }
  }

  function buildModelsEndpoint(apiUrl) {
    try {
      const url = new URL(apiUrl);
      if (url.pathname.includes('/chat/completions')) {
        url.pathname = url.pathname.replace('/chat/completions', '/models');
      } else if (url.pathname.includes('/v1/')) {
        url.pathname = '/v1/models';
      } else {
        url.pathname = '/v1/models';
      }
      url.search = '';
      return url.toString();
    } catch {
      return 'https://api.openai.com/v1/models';
    }
  }

  function isLikelyChatModel(modelId) {
    const id = (modelId || '').toLowerCase();
    const excluded = ['embedding', 'tts', 'whisper', 'moderation', 'image', 'speech', 'audio', 'rerank'];
    return !excluded.some(keyword => id.includes(keyword));
  }

  function setModelOptions(modelIds, selectedValue) {
    const modelInput = document.getElementById('titleSummaryModel');
    const modelOptions = document.getElementById('titleSummaryModelOptions');
    const unique = Array.from(new Set(modelIds.filter(Boolean)));
    const finalOptions = unique.length > 0 ? unique : ['gpt-4o-mini'];

    if (selectedValue && !finalOptions.includes(selectedValue)) {
      finalOptions.unshift(selectedValue);
    }

    modelOptions.innerHTML = finalOptions
      .map(model => `<option value="${escapeHtml(model)}"></option>`)
      .join('');

    modelInput.value = selectedValue || finalOptions[0];
  }

  function setLoadModelsResult(text, status) {
    elements.loadModelsResult.textContent = text;
    elements.loadModelsResult.classList.remove('success', 'error');
    if (status) {
      elements.loadModelsResult.classList.add(status);
    }
  }

  function exportCurrentTitles() {
    const now = new Date();
    const timeText = now.toLocaleString('zh-CN');
    const dateText = now.toISOString().slice(0, 10);
    const { filteredPrompts, filteredOrphans } = filterDataByQuery(
      state.prompts,
      state.orphanSteps,
      state.searchQuery
    );

    const lines = [
      '# 当前标题导出',
      '',
      `- 导出时间：${timeText}`,
      `- 标题组数：${filteredPrompts.length}`,
      `- 孤立标题数：${filteredOrphans.length}`,
      ''
    ];

    if (filteredPrompts.length === 0 && filteredOrphans.length === 0) {
      lines.push('当前无可导出标题。');
    }

    filteredPrompts.forEach((prompt, index) => {
      const promptTitle = String(prompt.title || prompt.content || `问题 ${index + 1}`).trim();
      const titleSource = prompt.titleSource === 'ai' ? 'AI总结' : '原始';
      lines.push(`## ${index + 1}. ${promptTitle}`);
      lines.push(`- Prompt标题来源：${titleSource}`);
      lines.push(`- 一级标题数量：${(prompt.children || []).length}`);
      lines.push('');

      (prompt.children || []).forEach((step, stepIndex) => {
        const source = step.headingSource === 'ai' ? 'AI' : '规则';
        lines.push(`${stepIndex + 1}. ${step.title}（来源:${source}）`);
      });
      lines.push('');
    });

    if (filteredOrphans.length > 0) {
      lines.push('## 其他步骤');
      lines.push('');
      filteredOrphans.forEach((step, index) => {
        const source = step.headingSource === 'ai' ? 'AI' : '规则';
        lines.push(`${index + 1}. ${step.title}（来源:${source}）`);
      });
      lines.push('');
    }

    const fileName = `titles-export-${dateText}.md`;
    downloadMarkdownFile(fileName, `${lines.join('\n').trim()}\n`);
    showStatusMessage('标题导出完成');
  }

  function setKnowledgeResult(text, status) {
    if (!elements.knowledgeOrganizeResult) return;
    elements.knowledgeOrganizeResult.textContent = text;
    elements.knowledgeOrganizeResult.classList.remove('success', 'error');
    if (status) {
      elements.knowledgeOrganizeResult.classList.add(status);
    }
  }

  async function runKnowledgeOrganize() {
    const apiUrl = normalizeChatCompletionsEndpoint((state.settings.titleSummaryApiUrl || '').trim());
    const apiKey = (state.settings.titleSummaryApiKey || '').trim();
    const model = (state.settings.titleSummaryModel || '').trim();

    if (!apiUrl || !apiKey || !model) {
      setKnowledgeResult('请先配置 AI 地址/Key/模型', 'error');
      return;
    }

    if (!elements.runKnowledgeOrganizeBtn) {
      return;
    }

    elements.runKnowledgeOrganizeBtn.disabled = true;
    if (elements.organizeKnowledgeBtn) {
      elements.organizeKnowledgeBtn.disabled = true;
    }
    setKnowledgeResult('整理中，请耐心等待（最长约2分钟）...', '');

    try {
      let knowledgePayload = await sendToContent({ type: 'GET_PAGE_KNOWLEDGE' });
      let conversationText = (knowledgePayload?.conversationText || '').trim();

      if (!conversationText || conversationText === '## 用户问题\n\n## AI 回答') {
        setKnowledgeResult('正在重新扫描页面内容...', '');
        await sendToContent({ type: 'REFRESH_STEPS' });
        await new Promise(resolve => setTimeout(resolve, 1000));
        knowledgePayload = await sendToContent({ type: 'GET_PAGE_KNOWLEDGE' });
        conversationText = (knowledgePayload?.conversationText || '').trim();
      }

      if (!conversationText || conversationText === '## 用户问题\n\n## AI 回答') {
        setKnowledgeResult('当前页面无可整理内容（请确认页面已加载对话）', 'error');
        return;
      }

      const structure = await summarizeKnowledgeStructure({
        apiUrl,
        apiKey,
        model,
        payload: knowledgePayload
      });

      const noteTitle = buildKnowledgeNoteTitle(knowledgePayload?.pageTitle || '');
      const files = buildKnowledgeFiles(noteTitle, structure, knowledgePayload);
      await exportKnowledgeFiles(noteTitle, files);
      setKnowledgeResult(`整理完成，已导出：${noteTitle}`, 'success');
      showStatusMessage('知识整理完成');
    } catch (error) {
      const message = error?.message || '整理失败';
      setKnowledgeResult(`失败: ${message}`, 'error');
    } finally {
      elements.runKnowledgeOrganizeBtn.disabled = false;
      if (elements.organizeKnowledgeBtn) {
        elements.organizeKnowledgeBtn.disabled = false;
      }
    }
  }

  async function summarizeKnowledgeStructure({ apiUrl, apiKey, model, payload }) {
    const systemPrompt = [
      '你是知识管理助手。将对话提炼为结构化 JSON，严禁返回 JSON 以外内容。',
      '',
      '【最重要的规则】',
      '- 严禁复制粘贴原文！你必须用自己的话重新组织表达。',
      '- 去除一切对话体表达（"你说"、"我觉得"、emoji、修辞手法、视频脚本标记等）。',
      '- 有价值的知识点要尽可能完整保留其核心信息，篇幅不限，确保读者不需要回看原文。',
      '- 无价值的内容（寒暄、重复、过渡语、口水话）直接丢弃。',
      '- 相似/重复内容必须合并为一个知识点，不要逐条问答罗列。',
      '- 如果用户标记了重点内容，必须完整保留在最相关分类的 items 中，字段 "is_highlight": true 标记。',
      '',
      '【输出格式】使用中文，仅输出合法 JSON（无 markdown 代码块标记）：',
      '{',
      '  "overview": ["全文核心要点1","要点2","要点3"],',
      '  "knowledge_categories": [',
      '    {',
      '      "name": "主题分类名",',
      '      "summary": "一句话概括该分类",',
      '      "items": [',
      '        {',
      '          "title": "知识点标题",',
      '          "content": "用自己的话完整概括该知识点，确保信息不丢失",',
      '          "source_prompt": "对应问题概要或留空",',
      '          "tags": ["标签"]',
      '        }',
      '      ]',
      '    }',
      '  ],',
      '  "tasks": [',
      '    {',
      '      "id": "T1",',
      '      "title": "任务标题",',
      '      "status": "todo|doing|done|risk",',
      '      "goal": "一句话目标",',
      '      "actions": ["动作"],',
      '      "acceptance": ["验收标准"],',
      '      "outputs": [{"name": "产出名", "content": "一句话摘要"}]',
      '    }',
      '  ]',
      '}',
      '',
      '【时序优先级】',
      '对话内容按时间排列，越靠后的内容越新、越重要。',
      '- 后半段对话中的观点、结论、方法论是整理的核心，必须详细保留。',
      '- 前半段如果只是铺垫或已被后续内容覆盖/修正，可以大幅精简或合并。',
      '- 如果前后内容有矛盾，以靠后的结论为准。',
      '- overview 和 knowledge_categories 的排列顺序也应体现重要性：最核心的放最前面。',
      '',
      '【其他要求】',
      '1. overview 控制在 3-6 条。',
      '2. knowledge_categories 按主题归类，每类 3-8 个 items。',
      '3. 优先保留高价值、可复用的知识，忽略寒暄、重复、过渡性内容。',
      '4. 若无明确待办任务，tasks 为空数组。',
      '5. 所有数组至少可为空数组。'
    ].join('\n');

    // 逐级降载重试，避免长上下文导致超时
    const attempts = [
      {
        context: buildKnowledgePromptContext(payload, {
          conversationLimit: 50000,
          promptLimit: 60
        }),
        timeoutMs: 120000,
        maxTokens: 4000
      },
      {
        context: buildKnowledgePromptContext(payload, {
          conversationLimit: 22000,
          promptLimit: 30
        }),
        timeoutMs: 90000,
        maxTokens: 3000
      },
      {
        context: buildKnowledgePromptContext(payload, {
          conversationLimit: 12000,
          promptLimit: 15
        }),
        timeoutMs: 60000,
        maxTokens: 2000
      }
    ];

    let lastError = null;
    for (const attempt of attempts) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), attempt.timeoutMs);
      try {
        const response = await fetch(apiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            max_tokens: attempt.maxTokens,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: attempt.context }
            ]
          }),
          signal: controller.signal
        });

        const data = await response.json().catch(() => ({}));
        const errMsg = getBusinessErrorMessage(data);
        const assistantText = extractAssistantText(data);
        if (response.ok && !errMsg && assistantText) {
          const parsed = extractJsonFromText(assistantText);
          if (parsed) {
            return ensureChineseReadableStructure(normalizeKnowledgeStructure(parsed, payload), payload);
          }
          const repaired = await repairJsonWithModel({
            apiUrl,
            apiKey,
            model,
            rawText: assistantText
          });
          if (repaired) {
            return ensureChineseReadableStructure(normalizeKnowledgeStructure(repaired, payload), payload);
          }
          const fallbackStructure = buildFallbackStructureFromText(assistantText, payload);
          if (fallbackStructure) {
            return ensureChineseReadableStructure(fallbackStructure, payload);
          }
          lastError = new Error('AI 未返回合法 JSON 结构');
          continue;
        }
        lastError = new Error(errMsg || data?.error?.message || `HTTP ${response.status}`);
      } catch (error) {
        lastError = error?.name === 'AbortError'
          ? new Error('知识整理请求超时')
          : error;
      } finally {
        clearTimeout(timeout);
      }
    }

    throw lastError || new Error('知识整理失败');
  }

  function extractJsonFromText(text) {
    const raw = String(text || '').trim();
    if (!raw) return null;

    const candidates = [];
    candidates.push(raw);
    candidates.push(stripMarkdownCodeFence(raw));

    const objectMatch = raw.match(/\{[\s\S]*\}/);
    if (objectMatch?.[0]) {
      candidates.push(objectMatch[0]);
      candidates.push(stripMarkdownCodeFence(objectMatch[0]));
    }

    for (const candidate of candidates) {
      const normalized = normalizeJsonCandidate(candidate);
      if (!normalized) continue;
      try {
        return JSON.parse(normalized);
      } catch {
        // try next
      }
    }

    return null;
  }

  function stripMarkdownCodeFence(text) {
    const normalized = String(text || '').trim();
    return normalized
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/i, '')
      .trim();
  }

  function normalizeJsonCandidate(text) {
    let s = String(text || '').trim();
    if (!s) return '';
    s = s.replace(/<think[\s\S]*?<\/think>/gi, '').trim();
    s = s.replace(/^[^\{]*/, '');
    s = s.replace(/[^\}]*$/, (tail) => (tail.includes('}') ? tail : ''));
    s = s.replace(/，/g, ',').replace(/：/g, ':');
    s = s.replace(/,\s*([}\]])/g, '$1'); // 去尾逗号
    return s.trim();
  }

  async function repairJsonWithModel({ apiUrl, apiKey, model, rawText }) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 1200,
          messages: [
            {
              role: 'system',
              content: '请将输入内容修复为合法 JSON。只输出 JSON 本身，不要解释，不要代码块。'
            },
            {
              role: 'user',
              content: rawText.slice(0, 30000)
            }
          ]
        }),
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      const errMsg = getBusinessErrorMessage(data);
      const assistantText = extractAssistantText(data);
      if (!response.ok || errMsg || !assistantText) return null;
      return extractJsonFromText(assistantText);
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  function normalizeKnowledgeStructure(structure, payload) {
    const overview = Array.isArray(structure?.overview) ? structure.overview.filter(Boolean) : [];
    const categories = Array.isArray(structure?.knowledge_categories) ? structure.knowledge_categories : [];
    const tasks = Array.isArray(structure?.tasks) ? structure.tasks : [];

    const normalized = {
      overview,
      knowledge_categories: categories.map((cat, catIndex) => ({
        name: String(cat?.name || `未命名分类${catIndex + 1}`).trim(),
        summary: String(cat?.summary || '').trim(),
        items: Array.isArray(cat?.items) ? cat.items.map((item, itemIndex) => ({
          title: String(item?.title || `知识点${itemIndex + 1}`).trim(),
          content: String(item?.content || '').trim(),
          source_prompt: String(item?.source_prompt || '').trim(),
          tags: Array.isArray(item?.tags) ? item.tags.filter(Boolean).map(tag => String(tag).trim()) : []
        })) : []
      })),
      tasks: tasks.map((task, taskIndex) => ({
        id: String(task?.id || `T${taskIndex + 1}`).trim(),
        title: String(task?.title || `任务${taskIndex + 1}`).trim(),
        status: normalizeTaskStatus(task?.status),
        goal: String(task?.goal || '').trim(),
        actions: Array.isArray(task?.actions) ? task.actions.filter(Boolean).map(x => String(x).trim()) : [],
        acceptance: Array.isArray(task?.acceptance) ? task.acceptance.filter(Boolean).map(x => String(x).trim()) : [],
        outputs: Array.isArray(task?.outputs) ? task.outputs.map((output, outputIndex) => ({
          name: String(output?.name || `产出${outputIndex + 1}`).trim(),
          content: String(output?.content || '').trim()
        })) : []
      })),
      meta: {
        source: payload?.pageUrl || '',
        captured_at: payload?.capturedAt || new Date().toISOString()
      }
    };
    return fillStructureFromPayloadIfWeak(normalized, payload);
  }

  function normalizeTaskStatus(status) {
    const value = String(status || '').toLowerCase();
    if (['todo', '待办', 'pending'].includes(value)) return 'todo';
    if (['doing', '进行中', 'in_progress'].includes(value)) return 'doing';
    if (['done', '已完成', 'completed'].includes(value)) return 'done';
    if (['risk', '风险', 'blocked'].includes(value)) return 'risk';
    return 'todo';
  }

  function fillStructureFromPayloadIfWeak(structure, payload) {
    const prompts = Array.isArray(payload?.prompts) ? payload.prompts : [];
    const promptBasedOverview = prompts
      .map((p) => String(p?.title || p?.content || '').trim())
      .filter(Boolean)
      .slice(0, 8);

    if (!Array.isArray(structure.overview) || structure.overview.length === 0) {
      structure.overview = promptBasedOverview.length ? promptBasedOverview : ['基于当前对话提炼的要点'];
    }

    const hasKnowledgeItems = Array.isArray(structure.knowledge_categories)
      && structure.knowledge_categories.some(cat => Array.isArray(cat?.items) && cat.items.length > 0);
    if (!hasKnowledgeItems) {
      structure.knowledge_categories = [{
        name: '对话知识',
        summary: '根据当前页面对话自动整理',
        items: prompts.slice(0, 12).map((p, idx) => ({
          title: String(p?.title || `知识点${idx + 1}`).trim(),
          content: buildPromptRichContent(p),
          source_prompt: String(p?.content || '').slice(0, 120),
          tags: []
        }))
      }];
    }

    if (!Array.isArray(structure.tasks) || structure.tasks.length === 0) {
      structure.tasks = deriveTasksFromPrompts(prompts);
    }

    return structure;
  }

  function buildPromptRichContent(prompt) {
    const content = String(prompt?.content || '').trim();
    const steps = Array.isArray(prompt?.steps) ? prompt.steps : [];
    const stepLines = steps
      .slice(0, 12)
      .map((step, idx) => {
        const title = String(step?.title || '').trim();
        if (!title) return '';
        const status = String(step?.status || 'pending');
        const source = String(step?.source || 'rule');
        return `${idx + 1}. ${title}（状态:${status}，来源:${source}）`;
      })
      .filter(Boolean);

    if (!content && !stepLines.length) return '（无内容）';
    if (!stepLines.length) return content;
    return [
      content ? `问题：${content}` : '',
      '',
      '关联步骤：',
      ...stepLines
    ].filter(Boolean).join('\n');
  }

  function deriveTasksFromPrompts(prompts) {
    const taskCandidates = [];
    prompts.forEach((p) => {
      (p?.steps || []).forEach((s) => {
        const title = String(s?.title || '').trim();
        if (!title) return;
        if (/任务|todo|待办|改造|实现|修复|优化|上线|联调|测试|部署|发布|重构|排查/.test(title)) {
          taskCandidates.push({
            title,
            status: normalizeTaskStatus(s?.status || 'todo'),
            source: String(p?.title || p?.content || '').trim()
          });
        }
      });
    });

    return taskCandidates.slice(0, 20).map((item, idx) => ({
      id: `T${idx + 1}`,
      title: item.title,
      status: item.status || 'todo',
      goal: item.title,
      actions: [item.title],
      acceptance: [],
      outputs: item.source ? [{ name: '来源上下文', content: item.source }] : []
    }));
  }

  function containsMostlyEnglish(text) {
    const raw = String(text || '');
    if (!raw) return false;
    const chineseChars = (raw.match(/[\u4e00-\u9fa5]/g) || []).length;
    const englishChars = (raw.match(/[A-Za-z]/g) || []).length;
    return englishChars > chineseChars * 2;
  }

  function ensureChineseReadableStructure(structure, payload) {
    const fixed = fillStructureFromPayloadIfWeak(structure, payload);

    if (Array.isArray(fixed.overview)) {
      fixed.overview = fixed.overview.map((line, idx) => {
        const text = String(line || '').trim();
        if (!text) return `要点${idx + 1}`;
        if (/^要点\d+$/i.test(text)) {
          const fallback = String(payload?.prompts?.[idx]?.title || payload?.prompts?.[idx]?.content || '').trim();
          return fallback || text;
        }
        if (containsMostlyEnglish(text)) {
          const fallback = String(payload?.prompts?.[idx]?.title || payload?.prompts?.[idx]?.content || '').trim();
          return fallback || `要点${idx + 1}`;
        }
        return text;
      });
    }

    fixed.knowledge_categories = (fixed.knowledge_categories || []).map((cat, catIdx) => ({
      ...cat,
      name: containsMostlyEnglish(cat?.name) ? `分类${catIdx + 1}` : String(cat?.name || `分类${catIdx + 1}`),
      summary: containsMostlyEnglish(cat?.summary) ? '由当前对话整理提炼' : String(cat?.summary || ''),
      items: (cat?.items || []).map((item, itemIdx) => {
        const fallbackPrompt = payload?.prompts?.[itemIdx];
        const fallbackTitle = String(fallbackPrompt?.title || `知识点${itemIdx + 1}`);
        const fallbackContent = buildPromptRichContent(fallbackPrompt);
        const itemContent = String(item?.content || '').trim();
        return {
          ...item,
          title: containsMostlyEnglish(item?.title) ? fallbackTitle : String(item?.title || fallbackTitle),
          content: (!itemContent || itemContent.length < 20 || containsMostlyEnglish(item?.content))
            ? (fallbackContent || itemContent || '（无内容）')
            : itemContent
        };
      })
    }));

    fixed.tasks = (fixed.tasks || []).map((task, taskIdx) => ({
      ...task,
      title: containsMostlyEnglish(task?.title) ? `任务${taskIdx + 1}` : String(task?.title || `任务${taskIdx + 1}`),
      goal: containsMostlyEnglish(task?.goal) ? String(task?.title || `任务${taskIdx + 1}`) : String(task?.goal || '')
    }));

    return fixed;
  }

  function buildFallbackStructureFromText(text, payload) {
    const raw = String(text || '').trim();
    if (!raw) return null;

    const lines = raw
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);
    if (!lines.length) return null;

    const overview = [];
    const tasks = [];
    const knowledgeItems = [];
    let currentSection = 'overview';

    lines.forEach((line) => {
      const lower = line.toLowerCase();
      if (line.startsWith('#')) {
        if (/任务|todo|action|待办|计划/.test(lower)) {
          currentSection = 'task';
        } else if (/知识|总结|结构|内容|分析/.test(lower)) {
          currentSection = 'knowledge';
        } else {
          currentSection = 'overview';
        }
        return;
      }

      const normalizedLine = line.replace(/^[-*]\s+/, '').replace(/^\d+[.)、]\s+/, '').trim();
      if (!normalizedLine) return;

      if (currentSection === 'task' || /^(\[.\]\s*)?/.test(line) && /任务|todo|待办|完成|修复|实现|整理/.test(lower)) {
        const taskTitle = normalizedLine.slice(0, 80);
        tasks.push({
          id: `T${tasks.length + 1}`,
          title: taskTitle,
          status: inferTaskStatusByLine(line),
          goal: taskTitle,
          actions: [taskTitle],
          acceptance: [],
          outputs: []
        });
        return;
      }

      if (currentSection === 'knowledge') {
        knowledgeItems.push({
          title: normalizedLine.slice(0, 60),
          content: normalizedLine,
          source_prompt: '',
          tags: []
        });
        return;
      }

      if (overview.length < 10) {
        overview.push(normalizedLine);
      }
    });

    if (!overview.length) {
      overview.push('本次整理由降级解析生成，请人工复核。');
    }

    const categories = [{
      name: '对话整理',
      summary: '由模型输出文本自动提取生成',
      items: knowledgeItems.length ? knowledgeItems : lines.slice(0, 12).map((line, idx) => ({
        title: `要点${idx + 1}`,
        content: line,
        source_prompt: '',
        tags: []
      }))
    }];

    return normalizeKnowledgeStructure({
      overview,
      knowledge_categories: categories,
      tasks
    }, payload);
  }

  function inferTaskStatusByLine(line) {
    const text = String(line || '').toLowerCase();
    if (text.includes('已完成') || text.includes('done') || text.includes('[x]')) return 'done';
    if (text.includes('进行中') || text.includes('doing') || text.includes('in progress')) return 'doing';
    if (text.includes('风险') || text.includes('阻塞') || text.includes('blocked')) return 'risk';
    return 'todo';
  }

  function buildKnowledgePromptContext(payload, options = {}) {
    const promptLimit = Math.max(1, options.promptLimit || 20);
    const conversationLimit = Math.max(2000, options.conversationLimit || 12000);
    const promptData = (payload?.prompts || []).slice(-promptLimit).map((prompt) => ({
      title: prompt?.title || '',
      content: prompt?.content || '',
      aiHeadingStatus: prompt?.aiHeadingStatus || 'idle',
      steps: (prompt?.steps || []).slice(0, 20).map((step) => ({
        title: step?.title || '',
        status: step?.status || 'pending',
        source: step?.source || 'rule'
      }))
    }));

    const fullText = String(payload?.conversationText || '');
    let compactConversation;
    if (fullText.length <= conversationLimit) {
      compactConversation = fullText;
    } else {
      const headSize = Math.floor(conversationLimit * 0.3);
      const tailSize = conversationLimit - headSize - 30;
      compactConversation = fullText.slice(0, headSize)
        + '\n\n... （中间部分已省略，以下为更重要的近期对话） ...\n\n'
        + fullText.slice(-tailSize);
    }

    const highlights = (payload?.highlights || []).map(h => h.text).filter(Boolean);
    const parts = [
      `页面标题：${payload?.pageTitle || ''}`,
      `页面地址：${payload?.pageUrl || ''}`,
      `采集时间：${payload?.capturedAt || ''}`,
      '输出语言：中文',
      '',
      'Prompt 与步骤信息（节选，越靠后越新）：',
      JSON.stringify(promptData, null, 2),
      '',
      '完整对话文本（越靠后的内容越新、越重要）：',
      compactConversation
    ];
    if (highlights.length > 0) {
      parts.push('', '【用户标记的重点内容（必须完整保留在整理结果中，放入最相关的分类下）】：');
      highlights.forEach((text, idx) => parts.push(`重点${idx + 1}：${text}`));
    }
    return parts.join('\n');
  }

  function buildKnowledgeNoteTitle(pageTitle) {
    const datePart = new Date().toISOString().slice(0, 10);
    const safeTitle = sanitizeFileName((pageTitle || '未命名页面').slice(0, 30));
    return `${datePart}-知识整理-${safeTitle}`;
  }

  function buildKnowledgeFiles(noteTitle, structure, payload) {
    const lines = [];
    const allItemTitles = [];
    const allCatNames = [];
    const allTaskTitles = [];
    const allTags = new Set();

    (structure.knowledge_categories || []).forEach(cat => {
      allCatNames.push(cat.name);
      (cat.items || []).forEach(item => {
        allItemTitles.push(item.title);
        (item.tags || []).forEach(t => allTags.add(t));
      });
    });
    (structure.tasks || []).forEach(task => {
      allTaskTitles.push(`${task.id} ${task.title}`);
    });

    lines.push('# 知识整理', '');
    lines.push(`- 页面：${payload?.pageTitle || ''}`);
    lines.push(`- 链接：${payload?.pageUrl || ''}`);
    lines.push(`- 采集时间：${payload?.capturedAt || ''}`);
    if (allTags.size) {
      lines.push(`- 关联主题：${[...allTags].map(t => `[[${t}]]`).join(' ')}`);
    }
    lines.push('');

    lines.push('## 总览', '');
    (structure.overview || []).forEach(item => lines.push(`- ${item}`));
    lines.push('');

    if (allCatNames.length || allTaskTitles.length) {
      lines.push('## 导航', '');
      if (allCatNames.length) {
        lines.push('**知识分类**');
        allCatNames.forEach(name => lines.push(`- [[#${name}|${name}]]`));
        lines.push('');
      }
      if (allTaskTitles.length) {
        lines.push('**任务**');
        allTaskTitles.forEach(title => lines.push(`- [[#${title}|${title}]]`));
        lines.push('');
      }
    }

    const statusLabels = { todo: '待办', doing: '进行中', done: '已完成', risk: '风险项' };
    const allTasks = structure.tasks || [];
    if (allTasks.length) {
      lines.push('## 任务', '');
      ['todo', 'doing', 'done', 'risk'].forEach((status) => {
        const tasks = allTasks.filter(t => t.status === status);
        if (!tasks.length) return;
        lines.push(`### ${statusLabels[status]}`, '');
        tasks.forEach((task) => {
          lines.push(`#### ${task.id} ${task.title}`, '');
          lines.push(`- 状态：${statusLabels[task.status] || task.status}`);
          lines.push(`- 目标：${task.goal || '未填写'}`);
          if (task.actions.length) {
            lines.push('', '**执行动作**');
            task.actions.forEach(x => lines.push(`- ${x}`));
          }
          if (task.acceptance.length) {
            lines.push('', '**验收标准**');
            task.acceptance.forEach(x => lines.push(`- ${x}`));
          }
          if (task.outputs.length) {
            lines.push('', '**产出**');
            task.outputs.forEach((output) => {
              lines.push(`- [[${output.name}]]：${output.content || '（无内容）'}`);
            });
          }
          lines.push('');
        });
      });
    }

    const categories = structure.knowledge_categories || [];
    if (categories.length) {
      lines.push('## 知识点', '');
      categories.forEach((cat) => {
        lines.push(`### ${cat.name}`, '');
        if (cat.summary) lines.push(cat.summary, '');
        (cat.items || []).forEach((item) => {
          const isHighlight = item.is_highlight;
          if (isHighlight) {
            lines.push(`#### 📌 ${item.title}`, '');
            lines.push('> [!important] 重点记录');
          } else {
            lines.push(`#### ${item.title}`, '');
          }
          const contentLines = String(item.content || '')
            .split('\n')
            .map(l => l.trim())
            .filter(Boolean);
          if (contentLines.length) {
            const prefix = isHighlight ? '> ' : '';
            contentLines.forEach(l => lines.push(`${prefix}${l}`));
          } else {
            lines.push(isHighlight ? '> （无内容）' : '（无内容）');
          }
          if (item.source_prompt) lines.push('', `> 来源问题：${item.source_prompt}`);
          if (item.tags?.length) {
            lines.push('', `关联：${item.tags.map(t => `[[${t}]]`).join(' ')}`);
          }
          lines.push('');
        });
      });
    }

    const highlights = (payload?.highlights || []).filter(h => h.text);
    if (highlights.length) {
      lines.push('## 📌 用户重点标记（原文）', '');
      highlights.forEach((h, idx) => {
        lines.push(`### 重点 ${idx + 1}`, '');
        lines.push('> [!quote] 原文标记');
        String(h.text).split('\n').forEach(l => lines.push(`> ${l}`));
        lines.push('');
      });
    }

    const content = withKnowledgeFrontmatter(lines.join('\n'), structure.meta, noteTitle, allTags);
    return [{ path: `${sanitizeFileName(noteTitle)}.md`, content }];
  }

  function withKnowledgeFrontmatter(markdown, meta, noteTitle, extraTags) {
    const sourceUrl = meta?.source || '';
    const capturedAt = meta?.captured_at || new Date().toISOString();
    const tags = ['ai-knowledge', 'chat-summary'];
    if (extraTags?.size) {
      [...extraTags].forEach(t => {
        const safe = sanitizeFileName(t);
        if (safe && !tags.includes(safe)) tags.push(safe);
      });
    }
    return [
      '---',
      `title: "${noteTitle}"`,
      `source: "${sourceUrl}"`,
      `captured_at: ${capturedAt}`,
      `tags: [${tags.join(', ')}]`,
      `aliases: ["${noteTitle}"]`,
      '---',
      '',
      markdown || ''
    ].join('\n');
  }

  async function exportKnowledgeFiles(noteTitle, files) {
    const vault = (state.settings.obsidianVault || '').trim();
    const folder = (state.settings.obsidianFolder || 'AI知识整理').trim().replace(/^\/+|\/+$/g, '');
    const file = files[0];
    if (!file) return;

    downloadMarkdownFile(sanitizeFileName(noteTitle) + '.md', file.content);

    if (!vault) return;
    const fullPath = folder ? `${folder}/${sanitizeFileName(noteTitle)}` : sanitizeFileName(noteTitle);
    const obsidianContent = file.content.slice(0, 12000);
    const uri = `obsidian://new?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(fullPath)}&content=${encodeURIComponent(obsidianContent)}`;
    await chrome.runtime.sendMessage({ type: 'OPEN_URL', url: uri });
  }

  function downloadMarkdownFile(fileName, content) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function sanitizeFileName(name) {
    return String(name || 'untitled')
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || 'untitled';
  }

  /**
   * HTML 转义
   */
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text || '';
    return div.innerHTML;
  }

  // 启动
  init();
})();
