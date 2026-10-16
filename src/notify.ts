/** 推送渠道：Telegram。没配环境变量就只写文件，不报错。 */

const stripMarkdown = (s: string): string =>
  s
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/^>\s?/gm, '');

function chunkByLine(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur.length + line.length + 1 > limit) {
      if (cur) chunks.push(cur);
      cur = '';
      if (line.length > limit) {
        for (let i = 0; i < line.length; i += limit) chunks.push(line.slice(i, i + limit));
        continue;
      }
    }
    cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

export async function pushTelegram(markdown: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    // CI 里静默跳过会造成「任务绿了但其实没推」的假成功 —— 直接失败，别骗自己。
    if (process.env.CI === 'true') {
      throw new Error('未配置 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID：Actions 上应配置为仓库 secret');
    }
    console.log('  · 未配置 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID，跳过推送（简报已写入文件）');
    return false;
  }
  const text = stripMarkdown(markdown);
  const chunks = chunkByLine(text, 3800);
  for (const c of chunks) {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: c, disable_web_page_preview: true }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Telegram 返回 ${res.status}: ${body.slice(0, 200)}`);
    }
  }
  console.log(`  · 已推送到 Telegram（${chunks.length} 条消息）`);
  return true;
}
