/**
 * 步骤检测模块
 * 负责从 Chatbot 回复中提取步骤信息
 */

const StepDetector = {
  // 步骤匹配正则表达式
  patterns: [
    // 数字开头的步骤: "1. xxx", "1) xxx", "1、xxx", "1．xxx"
    /^(\d+)[.、．)\s]+\s*(.+)/,
    // 方法/步骤/选项等关键词: "方法一", "步骤1", "选项A"
    /^(方法|步骤|选项|方案|阶段|Phase|Step|Method|Option)\s*[一二三四五六七八九十\d]+[：:.]?\s*(.+)/i,
    // 标题格式: "### 1. xxx", "## 步骤一"
    /^#{1,6}\s*(\d+)[.、．)\s]+\s*(.+)/,
    /^#{1,6}\s*(方法|步骤|选项|方案)[一二三四五六七八九十\d]+[：:.]?\s*(.+)/i,
    // 项目符号后跟数字: "- 1. xxx", "* 步骤一"
    /^[-*•]\s*(\d+)[.、．)\s]+\s*(.+)/,
    // 带括号的编号: "(1) xxx", "【1】xxx"
    /^[【\(（](\d+)[】\)）]\s*(.+)/,
    // 字母编号: "A. xxx", "a) xxx"
    /^([A-Za-z])[.)\s]+\s*(.+)/,
  ],

  // 子步骤匹配
  subStepPatterns: [
    /^\s+(\d+)[.、．)\s]+\s*(.+)/,
    /^\s+[-*•]\s*(.+)/,
    /^\s{2,}([a-z])[.)\s]+\s*(.+)/i,
  ],

  /**
   * 检测文本中的步骤
   * @param {string} text - 要检测的文本
   * @returns {Array} 检测到的步骤列表
   */
  detectSteps(text) {
    const lines = text.split('\n');
    const steps = [];
    let currentStep = null;

    lines.forEach((line, lineIndex) => {
      const trimmedLine = line.trim();
      if (!trimmedLine) return;

      // 检测主步骤
      for (const pattern of this.patterns) {
        const match = trimmedLine.match(pattern);
        if (match) {
          currentStep = {
            id: `step-${Date.now()}-${lineIndex}`,
            number: match[1],
            title: match[2] || trimmedLine,
            fullText: trimmedLine,
            lineIndex: lineIndex,
            subSteps: [],
            status: 'pending' // pending, in_progress, completed, failed
          };
          steps.push(currentStep);
          break;
        }
      }

      // 检测子步骤
      if (currentStep) {
        for (const pattern of this.subStepPatterns) {
          const match = line.match(pattern);
          if (match && line.startsWith('  ')) {
            currentStep.subSteps.push({
              id: `substep-${Date.now()}-${lineIndex}`,
              title: match[2] || match[1],
              fullText: trimmedLine,
              lineIndex: lineIndex,
              status: 'pending'
            });
            break;
          }
        }
      }
    });

    return steps;
  },

  /**
   * 从 DOM 元素中提取步骤
   * @param {Element} element - DOM 元素
   * @returns {Array} 步骤信息
   */
  extractFromElement(element, options = {}) {
    const steps = [];
    const enableContentHeadingDetection = !!options.enableContentHeadingDetection;
    
    // 处理有序列表
    const orderedLists = element.querySelectorAll('ol');
    orderedLists.forEach((ol, olIndex) => {
      const items = ol.querySelectorAll(':scope > li');
      items.forEach((li, index) => {
        const step = this.createStepFromElement(li, index + 1, olIndex);
        if (step) {
          // 检测嵌套列表作为子步骤
          const nestedItems = li.querySelectorAll(':scope > ol > li, :scope > ul > li');
          nestedItems.forEach((nestedLi, nestedIndex) => {
            const subStep = this.createSubStepFromElement(nestedLi, nestedIndex + 1);
            if (subStep) {
              step.subSteps.push(subStep);
            }
          });
          steps.push(step);
        }
      });
    });

    // 处理标题元素 (h1-h6) 中的步骤
    const headings = element.querySelectorAll('h1, h2, h3, h4, h5, h6');
    headings.forEach((heading, index) => {
      const text = heading.textContent.trim();
      for (const pattern of this.patterns) {
        if (pattern.test(text)) {
          steps.push({
            id: `heading-step-${Date.now()}-${index}`,
            number: index + 1,
            title: text,
            fullText: text,
            element: heading,
            subSteps: [],
            status: 'pending'
          });
          break;
        }
      }
    });

    // 可选：提取返回内容里的一级标题（# 标题 / h1）
    if (enableContentHeadingDetection) {
      const headingTexts = [];

      // 渲染后的一级标题
      element.querySelectorAll('h1').forEach((h1) => {
        const text = (h1.textContent || '').trim();
        if (text) headingTexts.push(text);
      });

      // 未渲染 Markdown 的 # 一级标题
      const rawText = element.textContent || '';
      rawText.split('\n').forEach((line) => {
        const match = line.trim().match(/^#\s+(.+)/);
        if (match?.[1]) {
          headingTexts.push(match[1].trim());
        }
      });

      headingTexts.forEach((title, index) => {
        if (!steps.find(s => s.title === title)) {
          steps.push({
            id: `content-heading-${Date.now()}-${index}`,
            number: index + 1,
            title,
            fullText: `# ${title}`,
            element,
            subSteps: [],
            status: 'pending'
          });
        }
      });
    }

    // 处理段落中的步骤格式文本
    const paragraphs = element.querySelectorAll('p, div.message-content, div[class*="prose"]');
    paragraphs.forEach((p) => {
      const text = p.textContent;
      const detectedSteps = this.detectSteps(text);
      detectedSteps.forEach(step => {
        step.element = p;
        // 避免重复添加
        if (!steps.find(s => s.title === step.title)) {
          steps.push(step);
        }
      });
    });

    return steps;
  },

  /**
   * 从列表项创建步骤对象
   */
  createStepFromElement(li, number, parentIndex) {
    const textContent = this.getDirectTextContent(li);
    if (!textContent.trim()) return null;

    return {
      id: `step-${Date.now()}-${parentIndex}-${number}`,
      number: number,
      title: textContent.trim().substring(0, 100),
      fullText: textContent.trim(),
      element: li,
      subSteps: [],
      status: 'pending'
    };
  },

  /**
   * 从嵌套列表项创建子步骤对象
   */
  createSubStepFromElement(li, number) {
    const textContent = this.getDirectTextContent(li);
    if (!textContent.trim()) return null;

    return {
      id: `substep-${Date.now()}-${number}`,
      number: number,
      title: textContent.trim().substring(0, 100),
      fullText: textContent.trim(),
      element: li,
      status: 'pending'
    };
  },

  /**
   * 获取元素的直接文本内容（不包括子元素）
   */
  getDirectTextContent(element) {
    let text = '';
    element.childNodes.forEach(node => {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent;
      } else if (node.nodeType === Node.ELEMENT_NODE && 
                 !['OL', 'UL'].includes(node.tagName)) {
        text += node.textContent;
      }
    });
    return text;
  },

  /**
   * 合并步骤列表，去除重复
   */
  mergeSteps(existingSteps, newSteps) {
    const merged = [...existingSteps];
    
    newSteps.forEach(newStep => {
      const exists = merged.find(s => 
        s.title === newStep.title || 
        (s.element && s.element === newStep.element)
      );
      
      if (!exists) {
        merged.push(newStep);
      }
    });

    return merged;
  }
};

// 导出供其他模块使用
if (typeof window !== 'undefined') {
  window.StepDetector = StepDetector;
}
