#!/usr/bin/env node

/**
 * File Agent - CLI 入口
 *
 * 使用方式：
 *   node index.mjs <任务描述>                        # 在当前目录执行
 *   node index.mjs <任务描述> --dir ./my-project     # 指定工作目录
 *   node index.mjs <任务描述> --model claude-opus-4-8 # 指定模型
 *
 * 环境变量：
 *   DEEPSEEK_API_KEY  - DeepSeek API 密钥（必需）
 *   FILE_AGENT_MODEL  - 默认模型（可选，默认 deepseek-chat）
 */

import 'dotenv/config';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

// ============================================================
// 参数解析
// ============================================================

async function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    task: '',
    workDir: process.cwd(),
    model: null,
    maxIterations: 30,
    interactive: false,
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--dir':
      case '-d':
        options.workDir = resolve(process.cwd(), args[++i]);
        break;
      case '--model':
      case '-m':
        options.model = args[++i];
        break;
      case '--endpoint':
        options.endpoint = args[++i];
        break;
      case '--max-iterations':
        options.maxIterations = parseInt(args[++i], 10);
        break;
      case '--interactive':
      case '-i':
        options.interactive = true;
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
      case '--version':
      case '-v':
        console.log('File Agent v1.0.0');
        process.exit(0);
      case '--read-task': {
        const filePath = resolve(process.cwd(), args[++i]);
        options.task = await readFile(filePath, 'utf-8');
        break;
      }
      default:
        if (!options.task) {
          options.task = args[i];
        } else {
          options.task += ' ' + args[i];
        }
    }
  }

  return options;
}

function printHelp() {
  console.log(`
  File Agent v1.0.0 — 智能文件操作助手

  用法:
    node index.mjs <任务描述> [选项]

  选项:
    -d, --dir <路径>        指定工作目录（默认当前目录）
    -m, --model <模型>      指定模型（默认 deepseek-chat）
    --endpoint <URL>        DeepSeek API 地址（默认 https://api.deepseek.com/v1）
    --max-iterations <N>    最大工具调用轮次（默认 30）
    -i, --interactive       交互模式
    --read-task <文件>      从文件读取任务描述
    -h, --help              显示帮助
    -v, --version           显示版本

  示例:
    node index.mjs "列出当前目录所有文件"
    node index.mjs "为 ./src 下所有 JS 文件添加 JSDoc 注释" -d ./my-project
    node index.mjs "重构这个模块" -m deepseek-reasoner

  环境变量:
    DEEPSEEK_API_KEY     必需
    FILE_AGENT_MODEL     默认模型名
  `);
}

// ============================================================
// Banner
// ============================================================

function printBanner(workDir) {
  console.log('╔══════════════════════════════════════════╗');
  console.log('║        🤖 File Agent                     ║');
  console.log('║    智能文件操作助手                       ║');
  console.log('╚══════════════════════════════════════════╝');
  console.log(`📂 工作目录: ${workDir}`);
  console.log('');
}

// ============================================================
// 交互模式 (REPL)
// ============================================================

function createRepl(agent) {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: '🤖 请输入任务 (exit 退出) > ',
  });

  console.log('\n交互模式已启动。输入任务描述，File Agent 将为你执行。');
  console.log('输入 "exit" 或 "quit" 退出。\n');

  rl.prompt();

  rl.on('line', async (line) => {
    const input = line.trim();
    if (!input) {
      rl.prompt();
      return;
    }
    if (['exit', 'quit', 'q'].includes(input.toLowerCase())) {
      console.log('再见！');
      rl.close();
      return;
    }

    console.log('\n' + '='.repeat(50));
    try {
      const result = await agent.run(input);
      console.log('\n' + '='.repeat(50));
      console.log('\n✅ 任务完成:\n');
      console.log(result);
    } catch (err) {
      console.error('\n❌ 出错:', err.message);
    }
    console.log('\n' + '-'.repeat(50) + '\n');
    rl.prompt();
  });

  rl.on('close', () => process.exit(0));
}

// ============================================================
// 主入口
// ============================================================

async function main() {
  const options = await parseArgs();

  // 检查 API Key
  const apiKey = process.env['DEEPSEEK_API_KEY'];
  if (!apiKey) {
    console.error('❌ 错误: 未设置 DEEPSEEK_API_KEY 环境变量');
    console.error('   请设置环境变量或在项目根目录创建 .env 文件:');
    console.error('   echo "DEEPSEEK_API_KEY=sk-..." > .env');
    process.exit(1);
  }

  // 检查工作目录
  if (!existsSync(options.workDir)) {
    console.error(`❌ 错误: 目录不存在: ${options.workDir}`);
    process.exit(1);
  }

  printBanner(options.workDir);

  const { FileAgent, setEndpoint } = await import('./src/agent.mjs');
  if (options.endpoint) {
    setEndpoint(options.endpoint);
  }
  const agent = new FileAgent({
    workDir: options.workDir,
    apiKey,
    model: options.model || undefined,
  });

  if (options.interactive) {
    createRepl(agent);
    return;
  }

  if (!options.task) {
    console.error('❌ 错误: 请提供任务描述');
    console.error('   用法: node index.mjs "你的任务描述"');
    console.error('   或:   node index.mjs -i 进入交互模式');
    process.exit(1);
  }

  console.log(`📝 任务: ${options.task}\n`);
  console.log('🔄 智能体开始工作...\n');
  console.log('─'.repeat(50));

  try {
    const result = await agent.run(options.task);
    console.log('\n' + '─'.repeat(50));
    console.log('\n✅ 任务完成!\n');
    console.log(result);
  } catch (err) {
    console.error('\n❌ 出错:', err.message);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
