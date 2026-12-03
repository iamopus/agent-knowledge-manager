import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type KeyboardEvent,
  type SetStateAction,
} from 'react';
import type { AnswerSource, ChatMessage } from '@pkm/shared';
import { ask, errorText } from '../api';
import { AgentSteps, type LiveStep } from '../components/AgentSteps';
import { Answer } from '../components/Answer';
import { Spinner } from '../components/Spinner';

export interface ChatTurn {
  id: number;
  question: string;
  answer: string;
  steps: LiveStep[];
  sources: AnswerSource[];
  status: 'running' | 'done' | 'stopped' | 'failed';
  error: string;
}

const MAX_QUESTION = 2_000;
const MAX_HISTORY_TURNS = 10;
const MAX_HISTORY_TEXT = 8_000;

const EXAMPLES = [
  'What have I written this week?',
  'What coffee does Sveta drink?',
  'Where does Illia work?',
];

/** Earlier questions and answers, so the agent understands "and before that?". */
function toHistory(turns: readonly ChatTurn[]): ChatMessage[] {
  return turns
    .filter((t) => t.status === 'done')
    .slice(-MAX_HISTORY_TURNS)
    .flatMap((t) => [
      { role: 'user' as const, content: t.question },
      { role: 'assistant' as const, content: t.answer.slice(0, MAX_HISTORY_TEXT) },
    ]);
}

interface Props {
  turns: ChatTurn[];
  setTurns: Dispatch<SetStateAction<ChatTurn[]>>;
}

export function ChatPage({ turns, setTurns }: Props) {
  const [text, setText] = useState('');
  const stop = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const running = turns.at(-1)?.status === 'running';

  // The page was left, so the agent is not needed: do not waste tokens.
  useEffect(() => () => stop.current?.abort(), []);

  const last = turns.at(-1);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [turns.length, last?.answer, last?.steps.length, last?.status]);

  const send = async (question: string) => {
    if (!question.trim() || running) return;
    const id = Date.now();
    const update = (change: (turn: ChatTurn) => Partial<ChatTurn>) =>
      setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...change(t) } : t)));

    const controller = new AbortController();
    stop.current = controller;
    setText('');
    setTurns((all) => [
      ...all,
      { id, question, answer: '', steps: [], sources: [], status: 'running', error: '' },
    ]);

    try {
      const history = toHistory(turns);
      for await (const event of ask({ question, history }, controller.signal)) {
        switch (event.type) {
          case 'text':
            update((t) => ({ answer: t.answer + event.delta }));
            break;
          case 'reset':
            update(() => ({ answer: '' }));
            break;
          case 'tool_start':
            update((t) => ({
              steps: [...t.steps, { id: event.id, tool: event.tool, input: event.input }],
            }));
            break;
          case 'tool_end':
            update((t) => ({
              steps: t.steps.map((s) => (s.id === event.step.id ? event.step : s)),
            }));
            break;
          case 'done':
            update(() => ({ ...event, status: 'done' }));
            break;
          case 'error':
            update(() => ({ status: 'failed', error: event.message }));
            break;
        }
      }
      // The stream closed without done or error: the connection was lost.
      update((t) =>
        t.status === 'running'
          ? { status: 'failed', error: 'The connection was lost, ask again' }
          : {},
      );
    } catch (err) {
      const stopped = controller.signal.aborted;
      update(() => ({
        status: stopped ? 'stopped' : 'failed',
        error: stopped ? '' : errorText(err),
      }));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(text);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // isComposing: Enter confirms a word in Japanese and similar input methods.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(text);
    }
  };

  return (
    <div className="chat">
      <h1 className="visually-hidden">Ask the knowledge base</h1>
      <div className="chat-log" role="log" aria-label="Conversation">
        {turns.length === 0 && (
          <div className="empty">
            <p>
              Ask something. The agent answers from your notes and shows where the answer came from.
            </p>
            <div className="row center">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className="button"
                  onClick={() => void send(example)}
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((turn) => (
          <Turn key={turn.id} turn={turn} />
        ))}
        <div ref={end} />
      </div>

      <form className="chat-form" onSubmit={submit}>
        <label htmlFor="question" className="visually-hidden">
          Question
        </label>
        <textarea
          id="question"
          rows={1}
          maxLength={MAX_QUESTION}
          placeholder="Ask about your notes"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {running ? (
          <button type="button" className="button" onClick={() => stop.current?.abort()}>
            Stop
          </button>
        ) : (
          <button type="submit" className="button primary" disabled={!text.trim()}>
            Ask
          </button>
        )}
      </form>
      {turns.length > 0 && !running && (
        <button type="button" className="button quiet small" onClick={() => setTurns([])}>
          Start over
        </button>
      )}
    </div>
  );
}

function Turn({ turn }: { turn: ChatTurn }) {
  const running = turn.status === 'running';
  return (
    <div className="turn">
      <p className="question">
        <span className="visually-hidden">Question: </span>
        {turn.question}
      </p>
      {/* aria-busy: a screen reader reads the whole answer, not word by word. */}
      <div className="answer card" aria-busy={running}>
        <AgentSteps steps={turn.steps} running={running} />
        {running && !turn.answer && <Spinner text="The agent is looking for an answer…" />}
        {turn.answer && <Answer text={turn.answer} sources={turn.sources} streaming={running} />}
        {turn.status === 'stopped' && <p className="muted">Stopped</p>}
        {turn.error && <p className="error">{turn.error}</p>}
      </div>
    </div>
  );
}
