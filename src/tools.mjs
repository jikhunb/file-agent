import { readdir, readFile, writeFile, unlink, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { glob } from 'node:fs/promises';

/* ============================================================
 * 工具定义：每个工具包含 name, description, input_schema, handler
 * 格式兼容 Anthropic Tool Use API
 * ============================================================ */

/**
 * 安全路径解析：确保操作不会逃逸到工作目录之外
 */
function safeResolve(workDir, targetPath) {
  const resolved = resolve(workDir, targetPath);
  const normalized = resolve(resolved);
  if (!normalized.startsWith(resolve(workDir))) {
    throw new Error(`❌ 路径逃逸拒绝: ${targetPath} 不在工作目录内`);
  }
  return normalized;
}

/**
 * 列出目录中的文件
 */
async function handleListFiles(args, workDir) {
  const dir = args.path ? safeResolve(workDir, args.path) : workDir;
  const pattern = args.pattern ?? '*';
  const entries = [];

  try {
    for await (const entry of glob(pattern, { cwd: dir, withFileTypes: true, dot: true })) {
      entries.push({
        name: entry.name,
        type: entry.isDirectory() ? 'directory' : 'file',
        path: relative(workDir, join(dir, entry.name)),
      });
    }

    // 按类型排序：目录在前，文件在后
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return JSON.stringify(entries, null, 2);
  } catch (err) {
    return `❌ 列出目录失败: ${err.message}`;
  }
}

/**
 * 读取文件内容
 */
async function handleReadFile(args, workDir) {
  const filePath = safeResolve(workDir, args.path);

  try {
    const content = await readFile(filePath, 'utf-8');
    const ext = args.path.split('.').pop() || 'txt';
    return `\`\`\`${ext}\n${content}\n\`\`\``;
  } catch (err) {
    return `❌ 读取文件失败: ${err.message}`;
  }
}

/**
 * 批量读取多个文件
 */
async function handleBatchReadFiles(args, workDir) {
  const paths = Array.isArray(args.paths) ? args.paths : [args.paths];
  const results = [];

  for (const p of paths) {
    try {
      const filePath = safeResolve(workDir, p);
      const content = await readFile(filePath, 'utf-8');
      const ext = p.split('.').pop() || 'txt';
      results.push(`===== ${p} =====\n\`\`\`${ext}\n${content}\n\`\`\``);
    } catch (err) {
      results.push(`===== ${p} =====\n❌ 读取失败: ${err.message}`);
    }
  }

  return results.join('\n\n');
}

/**
 * 写入/创建文件
 */
async function handleWriteFile(args, workDir) {
  const filePath = safeResolve(workDir, args.path);

  try {
    // 确保父目录存在
    const parentDir = filePath.split('/').slice(0, -1).join('/');
    if (!existsSync(parentDir)) {
      await mkdir(parentDir, { recursive: true });
    }

    await writeFile(filePath, args.content, 'utf-8');
    return `✅ 已写入 ${args.path} (${Buffer.byteLength(args.content, 'utf-8')} bytes)`;
  } catch (err) {
    return `❌ 写入文件失败: ${err.message}`;
  }
}

/**
 * 编辑文件（查找替换）
 */
async function handleEditFile(args, workDir) {
  const filePath = safeResolve(workDir, args.path);

  try {
    const content = await readFile(filePath, 'utf-8');

    if (!content.includes(args.old_string)) {
      return `❌ 编辑失败: 在 ${args.path} 中未找到匹配的文本。请检查 old_string 是否完全匹配（包括缩进）。`;
    }

    // 确保 old_string 唯一
    const occurrences = content.split(args.old_string).length - 1;
    if (occurrences > 1 && !args.replace_all) {
      return `❌ 编辑失败: "${args.old_string.slice(0, 40)}..." 在文件中出现了 ${occurrences} 次。请使用 replace_all: true 或提供更精确的匹配文本。`;
    }

    let newContent;
    if (args.replace_all) {
      newContent = content.replaceAll(args.old_string, args.new_string);
    } else {
      newContent = content.replace(args.old_string, args.new_string);
    }

    await writeFile(filePath, newContent, 'utf-8');
    return `✅ 已编辑 ${args.path} (替换了 ${occurrences} 处)`;
  } catch (err) {
    return `❌ 编辑文件失败: ${err.message}`;
  }
}

/**
 * 删除文件
 */
async function handleDeleteFile(args, workDir) {
  const filePath = safeResolve(workDir, args.path);

  try {
    await unlink(filePath);
    return `✅ 已删除 ${args.path}`;
  } catch (err) {
    return `❌ 删除文件失败: ${err.message}`;
  }
}

/**
 * 搜索文件内容 (grep)
 */
async function handleGrepFiles(args, workDir) {
  const pattern = args.pattern;
  const dir = args.path ? safeResolve(workDir, args.path) : workDir;
  const globPattern = args.glob ?? '**/*';

  const results = [];

  try {
    for await (const entry of glob(globPattern, { cwd: dir, nodir: true })) {
      try {
        const fullPath = join(dir, entry);
        const content = await readFile(fullPath, 'utf-8');
        const lines = content.split('\n');
        const matches = [];

        lines.forEach((line, idx) => {
          if (line.includes(pattern)) {
            matches.push(`  L${idx + 1}: ${line.trim().slice(0, 120)}`);
          }
        });

        if (matches.length > 0) {
          results.push(`📄 ${relative(workDir, fullPath)} (${matches.length} 处匹配):\n${matches.join('\n')}`);
        }
      } catch {
        // 跳过无法读取的文件
      }
    }

    if (results.length === 0) {
      return `未找到包含 "${pattern}" 的文件`;
    }
    return results.join('\n\n');
  } catch (err) {
    return `❌ 搜索文件失败: ${err.message}`;
  }
}

/**
 * 获取文件/目录信息
 */
async function handleGetInfo(args, workDir) {
  const targetPath = safeResolve(workDir, args.path);

  try {
    const stats = await stat(targetPath);
    const info = {
      path: args.path,
      type: stats.isDirectory() ? 'directory' : 'file',
      size: stats.size,
      sizeHuman: stats.isDirectory()
        ? '-'
        : stats.size < 1024
          ? `${stats.size} B`
          : stats.size < 1024 * 1024
            ? `${(stats.size / 1024).toFixed(1)} KB`
            : `${(stats.size / (1024 * 1024)).toFixed(1)} MB`,
      created: stats.birthtime,
      modified: stats.mtime,
      permissions: stats.mode.toString(8).slice(-3),
    };
    return JSON.stringify(info, null, 2);
  } catch (err) {
    return `❌ 获取信息失败: ${err.message}`;
  }
}

// ============================================================
// 工具注册表
// ============================================================

export const tools = [
  {
    name: 'list_files',
    description: '列出指定目录中的文件和子目录',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目录路径（相对工作目录），默认为根目录' },
        pattern: { type: 'string', description: 'glob 匹配模式，如 "**/*.js"、"*.txt"' },
      },
    },
    handler: handleListFiles,
  },
  {
    name: 'read_file',
    description: '读取指定文件的全部内容',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件路径（相对工作目录）' },
      },
      required: ['path'],
    },
    handler: handleReadFile,
  },
  {
    name: 'batch_read_files',
    description: '批量读取多个文件的内容，减少 API 调用次数',
    input_schema: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: '文件路径数组',
        },
      },
      required: ['paths'],
    },
    handler: handleBatchReadFiles,
  },
  {
    name: 'write_file',
    description: '创建新文件或覆盖已有文件的内容。会自动创建缺失的父目录。',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件路径（相对工作目录）' },
        content: { type: 'string', description: '文件内容' },
      },
      required: ['path', 'content'],
    },
    handler: handleWriteFile,
  },
  {
    name: 'edit_file',
    description: '编辑文件：查找并替换文本。注意：old_string 必须与文件中内容完全一致（包括缩进和空白字符）。',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件路径（相对工作目录）' },
        old_string: { type: 'string', description: '被替换的原始文本，必须完全匹配' },
        new_string: { type: 'string', description: '替换后的新文本' },
        replace_all: { type: 'boolean', description: '是否替换所有匹配项', default: false },
      },
      required: ['path', 'old_string', 'new_string'],
    },
    handler: handleEditFile,
  },
  {
    name: 'delete_file',
    description: '删除指定文件',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件路径（相对工作目录）' },
      },
      required: ['path'],
    },
    handler: handleDeleteFile,
  },
  {
    name: 'grep_files',
    description: '在文件中搜索文本内容（类似 grep）',
    input_schema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: '要搜索的文本' },
        path: { type: 'string', description: '搜索的目录路径，默认为根目录' },
        glob: { type: 'string', description: '文件匹配模式，如 "**/*.js"', default: '**/*' },
      },
      required: ['pattern'],
    },
    handler: handleGrepFiles,
  },
  {
    name: 'get_file_info',
    description: '获取文件或目录的详细信息（大小、类型、修改时间等）',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件或目录路径（相对工作目录）' },
      },
      required: ['path'],
    },
    handler: handleGetInfo,
  },
];

/** 获取工具定义的纯 JSON 版本（发送给 API） */
export function getToolDefinitions() {
  return tools.map(({ name, description, input_schema }) => ({
    name,
    description,
    input_schema,
  }));
}

/** 根据工具名称查找并执行对应的处理函数 */
export async function executeTool(name, args, workDir) {
  const tool = tools.find((t) => t.name === name);
  if (!tool) {
    return `❌ 未知工具: ${name}`;
  }
  try {
    return await tool.handler(args, workDir);
  } catch (err) {
    return `❌ 工具执行出错: ${err.message}`;
  }
}
