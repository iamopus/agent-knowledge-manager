import { Telegraf } from 'telegraf';
import { stripCitations, type Fact, type IngestSummary, type NamedFact } from '@pkm/shared';
import { config } from '../core/config.js';
import { DailyLimitError } from '../core/errors.js';
import { logger } from '../core/logger.js';
import { ingestNote, listNotes } from '../core/services/notesService.js';
import { answerQuestion } from '../core/query/queryAgent.js';
import { NotANoteError } from '../core/extractor/extractorAgent.js';
import { toLocalDate } from '../core/time.js';

const MAX_MESSAGE_LENGTH = 4000;

const errorText = (err: unknown, fallback: string): string =>
  err instanceof DailyLimitError ? err.message : fallback;

function truncate(text: string): string {
  if (text.length <= MAX_MESSAGE_LENGTH) return text;
  return text.slice(0, MAX_MESSAGE_LENGTH) + '\n...(cut off)';
}

function formatObjectValue(v: Fact['objectValue']): string {
  if (v === null || v === undefined) return '?';
  if (typeof v !== 'object') return String(v);
  return Object.values(v as Record<string, unknown>)
    .filter(Boolean)
    .join(' ');
}

const formatFact = (f: NamedFact): string =>
  `• ${f.subjectName} → ${f.predicate} → ${f.objectEntityName ?? formatObjectValue(f.objectValue)}`;

function formatSummary(summary: IngestSummary): string {
  const entitiesStr =
    summary.entities.length > 0
      ? summary.entities.map(({ entity }) => `${entity.name} (${entity.type})`).join(', ')
      : 'none found';

  let text = '✅ Saved\n';
  text += `\nEntities: ${entitiesStr}`;
  if (summary.facts.length > 0) {
    text += `\n\nFacts:\n${summary.facts.map(formatFact).join('\n')}`;
  }
  if (summary.replacedFacts.length > 0) {
    text += `\n\nNo longer true:\n${summary.replacedFacts.map(formatFact).join('\n')}`;
  }
  return text;
}

/**
 * Creates and starts the Telegram bot. Returns a function that stops it.
 * If TELEGRAM_BOT_TOKEN is not set, skips the start and logs a warning.
 */
export async function launchBot(): Promise<(() => void) | null> {
  const { TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USER_ID } = config;

  if (!TELEGRAM_BOT_TOKEN) {
    logger.warn('TELEGRAM_BOT_TOKEN is not set, the bot is off');
    return null;
  }
  if (!TELEGRAM_ALLOWED_USER_ID) {
    logger.warn('TELEGRAM_ALLOWED_USER_ID is not set, the bot is off');
    return null;
  }

  const bot = new Telegraf(TELEGRAM_BOT_TOKEN);

  // Without this, one message that took over 90 seconds would stop the whole bot.
  bot.catch((err) => {
    logger.error({ err }, 'bot: message failed');
  });

  bot.use(async (ctx, next) => {
    const fromId = ctx.from?.id;
    if (fromId !== TELEGRAM_ALLOWED_USER_ID) {
      logger.warn({ fromId }, 'bot: unauthorized user, ignoring');
      return;
    }
    return next();
  });

  bot.command('start', async (ctx) => {
    await ctx.reply(
      'Hi! I am your personal knowledge base.\n\n' +
        'Just write to me and I will remember it.\n' +
        'Start with ? or use /ask to ask a question about your notes.\n\n' +
        '/help — all commands\n' +
        '/recent — the last 5 notes',
    );
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(
      'Commands:\n' +
        '/start — greeting\n' +
        '/help — this help\n' +
        '/recent — the last 5 notes\n' +
        '/ask <question> — ask about your notes\n\n' +
        'Or just write, and I will save it as a note.\n' +
        'Or start with ? to ask a question.',
    );
  });

  bot.command('recent', async (ctx) => {
    try {
      const { items } = await listNotes({ limit: 5 });
      if (items.length === 0) {
        await ctx.reply('No notes yet.');
        return;
      }
      const text = items
        .map((n, i) => {
          const date = toLocalDate(n.createdAt);
          const preview = n.content.length > 120 ? n.content.slice(0, 120) + '…' : n.content;
          return `${i + 1}. [${date}] ${preview}`;
        })
        .join('\n\n');
      await ctx.reply(text);
    } catch (err) {
      logger.error({ err }, 'bot: /recent error');
      await ctx.reply('Could not load the notes.');
    }
  });

  bot.command('ask', async (ctx) => {
    const question = ctx.message.text.replace(/^\/ask\s*/i, '').trim();
    if (!question) {
      await ctx.reply('Write a question after /ask, for example:\n/ask what does Sveta like');
      return;
    }
    const requestId = String(ctx.message.message_id);
    try {
      await ctx.sendChatAction('typing');
      const { answer } = await answerQuestion({ question, requestId });
      await ctx.reply(truncate(stripCitations(answer)));
    } catch (err) {
      logger.error({ err }, 'bot: /ask error');
      await ctx.reply(errorText(err, 'Could not answer the question.'));
    }
  });

  bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    const requestId = String(ctx.message.message_id);

    if (text.startsWith('?')) {
      const question = text.slice(1).trim();
      if (!question) {
        await ctx.reply('Write a question after ?, for example:\n? what does Sveta like');
        return;
      }
      try {
        await ctx.sendChatAction('typing');
        const { answer } = await answerQuestion({ question, requestId });
        await ctx.reply(truncate(stripCitations(answer)));
      } catch (err) {
        logger.error({ err }, 'bot: question error');
        await ctx.reply(errorText(err, 'Could not answer the question.'));
      }
      return;
    }
    try {
      await ctx.sendChatAction('typing');
      const summary = await ingestNote({ content: text, source: 'telegram', requestId });
      const formatted = formatSummary(summary);
      await ctx.reply(truncate(formatted));
    } catch (err) {
      if (err instanceof NotANoteError) {
        const reply = err.agentReply || 'This does not look like a note.';
        await ctx.reply(truncate(reply));
      } else {
        logger.error({ err }, 'bot: ingest error');
        await ctx.reply(errorText(err, 'Could not save the note.'));
      }
    }
  });

  // launch() ends only together with the bot, so we wait for the start signal instead.
  let running = false;
  await new Promise<void>((resolve, reject) => {
    bot
      .launch(() => {
        running = true;
        resolve();
      })
      .catch((err: unknown) => {
        if (running) logger.error({ err }, 'bot: stopped with error');
        running = false;
        reject(err instanceof Error ? err : new Error(String(err)));
      });
  });
  logger.info('bot: started (long polling)');

  return () => {
    if (!running) return;
    running = false;
    try {
      bot.stop();
    } catch (err) {
      logger.warn({ err }, 'bot: already stopped');
    }
  };
}
