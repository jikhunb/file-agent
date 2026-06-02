import { getToolDefinitions, executeTool } from './tools.mjs';

/* ============================================================
 * File Agent —— 智能文件操作智能体
 *
 * 使用 DeepSeek V4 API (OpenAI 兼容格式) + Function Calling
 * 自动完成文件操作任务。
 * ============================================================ */

let DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1';

export function setEndpoint(url) {
  DEEPSEEK_BASE_URL = url.replace(/\/+$/, '');
}

export class FileAgent {
  #apiKey;
  #workDir;
  #model;
  #maxTokens;
  #systemPrompt;

  constructor({ workDir, apiKey, model = 'deepseek-chat', maxTokens = 8192 }) {
    if (!apiKey) {
      throw new Error('需要提供 DEEPSEEK_API_KEY');
    }

    this.#apiKey = apiKey;
    this.#workDir = workDir;
    this.#model = model;
    this.#maxTokens = maxTokens;

    this.#systemPrompt = `你是 File Agent，一个智能文件操作助手。你的核心能力是：

## 工作目录
当前工作目录是：${workDir}

## 可用工具
你可以使用以下工具来操作文件：
- **list_files** — 列出目录内容
- **read_file** — 读取文件完整内容
- **batch_read_files** — 批量读取多个文件
- **write_file** — 创建新文件或覆盖已有文件
- **edit_file** — 编辑文件（查找替换）
- **delete_file** — 删除文件
- **grep_files** — 在文件中搜索文本
- **get_file_info** — 获取文件信息

## 工作原则
1. **先读后写** — 在修改文件前，先读取了解当前内容
2. **批量操作** — 需要读取多个文件时，使用 batch_read_files 一次性完成
3. **精确编辑** — edit_file 的 old_string 必须与原文完全一致（包括缩进和空白），建议从文件中复制文本
4. **安全第一** — 删除操作前确认意图
5. **验证结果** — 修改后读取文件确认修改正确
6. **报告清晰** — 任务完成后用中文总结做了什么改动

## 输出规范
- 使用中文与用户交流
- 每次操作后简要说明结果
- 最终总结时列出所有变更的文件的路径和改动摘要`;
  }

  /**
   * 调用 DeepSeek Chat Completions API
   */
  async #callAPI(messages, tools) {
    const body = {
      model: this.#model,
      max_tokens: this.#maxTokens,
      messages,
      tools: tools.length > 0 ? tools : undefined,
      stream: false,
    };

    const response = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.#apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`${response.status} ${errText}`);
    }

    return await response.json();
  }

  /**
   * 执行一个任务
   * @param {string} task - 用户描述的任务
   * @param {object} [options]
   * @param {number} [options.maxIterations=30] - 最大工具调用轮次
   * @returns {Promise<string>} 最终回复
   */
  async run(task, { maxIterations = 30 } = {}) {
    const messages = [
      { role: 'system', content: this.#systemPrompt },
      { role: 'user', content: task },
    ];

    // 转换工具定义为 OpenAI function calling 格式
    const openaiTools = getToolDefinitions().map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.input_schema,
      },
    }));

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const data = await this.#callAPI(messages, openaiTools);
      const choice = data.choices?.[0];
      const message = choice?.message;

      if (!message) {
        return `❌ API 返回异常: ${JSON.stringify(data)}`;
      }

      // 输出模型回复中的文本
      if (message.content) {
        process.stdout.write(message.content);
      }

      // 检查是否有工具调用
      const toolCalls = message.tool_calls;
      if (!toolCalls || toolCalls.length === 0) {
        // 没有工具调用，任务完成
        process.stdout.write('\n');
        return message.content || '';
      }

      // 构造 assistant 消息（包含 tool_calls）
      const assistantMsg = { role: 'assistant', content: message.content || null };
      if (toolCalls) {
        assistantMsg.tool_calls = toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.function.name,
            arguments: tc.function.arguments,
          },
        }));
      }
      messages.push(assistantMsg);

      // 逐个执行工具调用
      const toolResults = [];
      for (const tc of toolCalls) {
        let args;
        try {
          args = JSON.parse(tc.function.arguments);
        } catch {
          args = {};
        }

        process.stdout.write(`\n🔧 调用: ${tc.function.name}(${JSON.stringify(args)})\n`);

        const result = await executeTool(tc.function.name, args, this.#workDir);

        const preview = result.split('\n').slice(0, 3).join('\n');
        process.stdout.write(`📋 结果: ${preview}${result.split('\n').length > 3 ? '...' : ''}\n`);

        toolResults.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: result,
        });
      }

      // 工具结果加入消息历史
      messages.push(...toolResults);
    }

    return '\n\n⚠️ 已达到最大迭代次数，任务可能未完成。';
  }
}

/**
 * 创建并运行智能体的便捷函数
 */
export async function runAgent(task, { workDir, apiKey, model, maxTokens, maxIterations } = {}) {
  const agent = new FileAgent({
    workDir: workDir || process.cwd(),
    apiKey: apiKey || process.env['DEEPSEEK_API_KEY'],
    model: model || process.env['FILE_AGENT_MODEL'] || 'deepseek-chat',
    maxTokens: maxTokens || 8192,
  });

  return await agent.run(task, { maxIterations: maxIterations || 30 });
}
