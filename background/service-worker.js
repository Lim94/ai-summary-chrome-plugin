/**
 * Background Service Worker
 * 处理扩展的后台逻辑和消息路由
 */

// 扩展安装/更新时的处理
chrome.runtime.onInstalled.addListener((details) => {
  console.log('[步骤导航器] 扩展已安装/更新:', details.reason);

  const defaultSettings = {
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
  };

  // 保留已有配置，仅补充缺失字段，避免扩展重载后丢失用户设置
  chrome.storage.local.get(['settings']).then((result) => {
    const existingSettings = result?.settings || {};
    const mergedSettings = { ...defaultSettings, ...existingSettings };
    return chrome.storage.local.set({ settings: mergedSettings });
  }).catch((error) => {
    console.error('[步骤导航器] 初始化设置失败:', error);
  });
});

// 点击扩展图标时打开 side panel
chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.sidePanel.open({ tabId: tab.id });
  } catch (error) {
    console.error('[步骤导航器] 打开侧边栏失败:', error);
  }
});

// 处理来自 content script 和 sidebar 的消息
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'STEPS_UPDATED':
      // 将步骤更新转发给 sidebar（现在包含 prompts）
      forwardToSidePanel(message, sender.tab?.id);
      break;
      
    case 'GET_CURRENT_TAB_STEPS':
      // sidebar 请求当前标签页的步骤
      getCurrentTabSteps(sendResponse);
      return true; // 异步响应
      
    case 'SEND_TO_CONTENT':
      // sidebar 发送消息给 content script
      sendToContentScript(message.payload, sendResponse);
      return true;
      
    case 'PROMPT_CAPTURED':
      // 新 Prompt 捕获，转发给 sidebar
      forwardToSidePanel(message, sender.tab?.id);
      break;

    case 'OPEN_URL':
      openExternalUrl(message.url, sendResponse);
      return true;
  }
});

/**
 * 转发消息到 side panel
 */
async function forwardToSidePanel(message, tabId) {
  try {
    // Side panel 会监听 runtime 消息
    chrome.runtime.sendMessage({
      type: 'STEPS_FROM_CONTENT',
      ...message,
      tabId: tabId
    }).catch(() => {
      // Side panel 可能未打开
    });
  } catch (error) {
    // 忽略错误
  }
}

/**
 * 获取当前标签页的步骤
 */
async function getCurrentTabSteps(sendResponse) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    
    if (!tab?.id) {
      sendResponse({ steps: [], error: '无法获取当前标签页' });
      return;
    }

    // 向 content script 请求步骤
    const response = await chrome.tabs.sendMessage(tab.id, { type: 'GET_STEPS' });
    sendResponse(response);
  } catch (error) {
    console.error('[步骤导航器] 获取步骤失败:', error);
    sendResponse({ steps: [], error: error.message });
  }
}

/**
 * 发送消息到 content script
 */
async function sendToContentScript(payload, sendResponse) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    
    if (!tab?.id) {
      sendResponse({ success: false, error: '无法获取当前标签页' });
      return;
    }

    const response = await chrome.tabs.sendMessage(tab.id, payload);
    sendResponse(response);
  } catch (error) {
    console.error('[步骤导航器] 发送消息失败:', error);
    sendResponse({ success: false, error: error.message });
  }
}

async function openExternalUrl(url, sendResponse) {
  try {
    if (!url) {
      sendResponse({ success: false, error: '缺少 URL' });
      return;
    }
    await chrome.tabs.create({ url });
    sendResponse({ success: true });
  } catch (error) {
    sendResponse({ success: false, error: error?.message || '打开链接失败' });
  }
}

// 监听标签页更新，在页面加载完成后通知 sidebar
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete') {
    // 延迟通知，等待 content script 初始化
    setTimeout(() => {
      chrome.runtime.sendMessage({
        type: 'TAB_READY',
        tabId: tabId,
        url: tab.url
      }).catch(() => {});
    }, 500);
  }
});

// 监听标签页切换
chrome.tabs.onActivated.addListener((activeInfo) => {
  chrome.runtime.sendMessage({
    type: 'TAB_CHANGED',
    tabId: activeInfo.tabId
  }).catch(() => {});
});
