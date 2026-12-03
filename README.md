# PKM: a personal knowledge base with an AI agent

Write notes in plain text. The agent remembers the people, places and facts in them, then answers questions and shows which notes the answer came from.

![Adding a note, asking a question, exploring the graph](docs/images/demo.gif)

> The recording uses made-up notes and scripted model replies. Everything else is the real app: server, database, agent loop and website.

## What it does

| You write                                                               | The app                                                                 |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| "Went to Aroma Kava with Sveta yesterday, she had a lactose-free latte" | Saves two entities and two facts, and works out the date of "yesterday" |
| "What coffee does Sveta drink?"                                         | Answers "Lactose-free latte" with a link to the note                    |
| "Illia left Spotify, he works at Figma now"                             | Replaces the old fact and keeps it in the history                       |
| "What is Sveta's phone number?"                                         | Is told to say that it found nothing, not to guess                      |

You can use it through the website, a Telegram bot or the HTTP API.

| Answer with sources                                              | Knowledge graph                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------ |
| ![Chat with the agent's steps and sources](docs/images/chat.png) | ![Graph of people, places and things](docs/images/graph.png) |

## What to look at in the code

- **An agent loop without a framework**, with streaming, tool calls, prompt caching and cancellation: [agentLoop.ts](server/src/core/llm/agentLoop.ts)
- **The agent never writes to the database.** It builds a draft, and the code saves it in one transaction: [commitDraft.ts](server/src/core/extractor/commitDraft.ts)
- **Evals** that measure answer quality, price and speed, plus tests for the evals themselves: [evals](server/evals)
- **Prompt injection tests:** what a tricked agent can and cannot do: [injection.test.ts](server/tests/integration/injection.test.ts)
- **212 automated tests**, 68 of them with a real Postgres. They run in CI together with type checks, the linter and a Docker build.

**Stack:** TypeScript, Node.js, Fastify, Postgres with pgvector, Claude, Voyage AI, React, Cytoscape, Telegraf, Vitest, Docker.

## How it works

```mermaid
flowchart LR
    subgraph SAVE["Saving a note"]
        N[Note] --> E[Extractor agent]
        E <-->|finds known entities| T1[Tools]
        E -->|draft| C[Code checks the draft]
    end
    C -->|one transaction| DB[(Postgres + pgvector)]
    T1 <--> DB
    subgraph ANSWER["Answering a question"]
        Q[Question] --> A[Query agent]
        A <-->|reads facts and notes| T2[Read-only tools]
        A --> S[Code checks the sources]
        S --> R[Answer with links]
    end
    T2 <--> DB
```

1. **Extractor agent** finds entities and facts in the note. It looks for known entities first, so "Sveta" and "Svetlana" can become one person.
2. **Code** saves the note, entities and facts together, or saves nothing. The text of the note is kept word for word.
3. **Query agent** searches facts and notes by meaning. It can only read.
4. **Code** removes any link to a note the agent has not actually seen.

## Decisions and trade-offs

| Decision                                                       | Why                                                                   | The price                                                          |
| -------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Own agent loop, no framework                                   | One file, easy to read, test and debug                                | I maintain streaming and limits myself                             |
| The agent makes a draft, the code writes                       | A failure at any step leaves no half-saved data                       | The agent cannot see its own changes in the database until the end |
| Facts in tables plus vector search, not only vector search     | Exact answers, a history of changes, a graph                          | Extraction can miss a fact. The original notes stay searchable     |
| A new fact replaces the old one, nothing is deleted            | "Where did Illia work before?" still works                            | The model must notice that something changed                       |
| One name and type means one entity                             | No duplicates, even when notes arrive at the same time                | Two people with the same name need a surname                       |
| Postgres for everything                                        | One database to run, and transactions across notes, facts and vectors | At a very large scale a separate vector database may be faster     |
| Answers in evals are checked by keywords, not by another model | Cheap and gives the same result every time                            | A rare correct wording may be marked as wrong                      |
| Fake Claude and Voyage at the network level in tests           | The real SDK, request format and stream parsing are tested, for free  | Says nothing about the quality of a real model                     |

### Bugs that taught me something

- **Vector search with a filter lost results.** The index took the 40 nearest rows and only then checked the type, so people could disappear behind hundreds of concepts. Fixed with iterative index scans and covered by a [test](server/tests/integration/entities.test.ts).
- **One slow message stopped the whole Telegram bot** after 90 seconds. Now an error stays inside its own message.
- **Notes written after midnight counted as "yesterday"**, because dates went to the model in UTC. Now they use the user's time zone.

### What is not done yet

- The evals have not been run with a real model yet, so there are no quality numbers here. The code and 83 examples are ready.
- The app is made for one user.

## Quick start

You need Node.js 22.12 or newer, Docker, and keys for [Anthropic](https://console.anthropic.com/) and [Voyage AI](https://www.voyageai.com/).

```sh
npm install
cp .env.example .env        # add ANTHROPIC_API_KEY and VOYAGE_API_KEY
docker compose up -d --wait postgres
npm run migrate
npm run dev:api
```

In a second terminal:

```sh
npm run dev:web
```

Open <http://localhost:5173>. The API is described at <http://localhost:3000/docs>.

Try it without the website:

```sh
curl -X POST http://localhost:3000/api/notes -H 'Content-Type: application/json' \
  -d '{"content":"Went to Aroma Kava with Sveta yesterday, she had a lactose-free latte"}'

curl -X POST http://localhost:3000/api/ask -H 'Content-Type: application/json' \
  -d '{"question":"What coffee does Sveta drink?"}'
```

**Telegram bot:** add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALLOWED_USER_ID` to `.env`. The bot starts together with the API and answers only you.

### Run in Docker

Add `API_TOKEN` to `.env`: at least 24 characters, for example from `openssl rand -hex 24`. Then:

```sh
docker compose --profile app up -d --build --wait
```

The website and the API open at <http://localhost:3000>. The database is updated automatically.

## Security

- **Login.** If `API_TOKEN` is set, every `/api` route needs the header `Authorization: Bearer <token>`. Without a token the API is available only on your computer.
- **Limits.** 20 agent requests per minute from one address, and a daily limit of Claude tokens.
- **Harmful instructions in notes.** The extractor agent only makes a draft, the query agent only reads. Neither can delete or change old notes. A fact can be marked as outdated, but it stays in the history.
- **Logs** contain no text of notes or questions.

Put it on the internet only behind HTTPS: the token is sent with every request.

## Quality checks (evals)

| Suite        | What it checks                                                                      | Examples |
| ------------ | ----------------------------------------------------------------------------------- | -------- |
| `extractor`  | Which entities and facts were found. Extra ones count as mistakes                   | 30       |
| `answers`    | Is the answer right, does it cite the source, does it admit when there is no answer | 34       |
| `duplicates` | Is one person saved once, does an old fact go to the history                        | 19       |

```sh
npm run evals                                          # all suites
npm run evals -- answers --model claude-opus-5-5       # another model
npm run evals -- extractor --reps 3 --max-cost 2       # three repeats, up to $2
npm run evals -- answers --only coffee,job-now         # only these examples
```

- A run spends money on Claude and Voyage. Without `--max-cost` every suite stops at $5.
- It uses its own database, `pkm_evals`, cleaned before every example. The working database does not change.
- A report with the price, time and agent steps is saved in `server/evals/results/`.
- A network failure is not counted as the agent's mistake, but the run is marked as incomplete.

The evals have their own [test](server/tests/integration/evals.test.ts): a perfect agent gets 100%, and an empty one gets no points for entities and facts.

<details>
<summary><b>API, commands, settings and project structure</b></summary>

### API

| Method | Path                | What it does                                                     |
| ------ | ------------------- | ---------------------------------------------------------------- |
| GET    | `/health`           | Checks the API and the database                                  |
| POST   | `/api/notes`        | Creates a note. Returns 422 if the text is not a note            |
| GET    | `/api/notes`        | Lists notes: `?limit=&offset=`                                   |
| GET    | `/api/notes/:id`    | One note with its entities and facts                             |
| DELETE | `/api/notes/:id`    | Deletes a note, its facts, and entities that appear nowhere else |
| POST   | `/api/notes/search` | Searches notes by meaning: `{query, limit?}`                     |
| POST   | `/api/ask`          | Answers a question: `{question, history?}`                       |
| POST   | `/api/ask/stream`   | The same, but the answer comes in parts (Server-Sent Events)     |
| GET    | `/api/entities`     | Lists entities: `?type=person&limit=&offset=`                    |
| GET    | `/api/entities/:id` | An entity and its facts                                          |
| GET    | `/api/graph`        | Data for the graph                                               |

Request and response formats are at `/docs` and in [types.ts](shared/src/types.ts). A link to a note inside an answer looks like `[#12]`.

Errors always look the same: `{"error": {"code": "not_found", "message": "Note not found"}}`.

### Commands

| Command                    | What it does                                                 |
| -------------------------- | ------------------------------------------------------------ |
| `npm run check`            | Format, linter, types and quick tests                        |
| `npm run test:integration` | Tests with Postgres. Creates a separate database, `pkm_test` |
| `npm run build`            | Builds everything                                            |
| `npm run evals`            | Measures agent quality                                       |
| `npm run dev:bot`          | Runs the bot without the API                                 |

### Settings

| Variable                                         | Required       | Default             |
| ------------------------------------------------ | -------------- | ------------------- |
| `DATABASE_URL`                                   | yes            | —                   |
| `ANTHROPIC_API_KEY`                              | for the agents | —                   |
| `VOYAGE_API_KEY`                                 | for the agents | —                   |
| `ANTHROPIC_MODEL`                                | no             | `claude-sonnet-4-6` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USER_ID` | for the bot    | —                   |
| `TIMEZONE`                                       | no             | `UTC`               |
| `PORT`                                           | no             | `3000`              |
| `HOST`                                           | no             | `127.0.0.1`         |
| `API_TOKEN`                                      | for Docker     | —                   |
| `DAILY_TOKEN_LIMIT`                              | no             | `500000`            |
| `LOG_LEVEL`                                      | no             | `info`              |
| `NODE_ENV`                                       | no             | `development`       |

### Project structure

```
server/src/core/        logic: agents, tools, database
server/src/api/         HTTP API (Fastify)
server/src/bot/         Telegram bot
server/migrations/      database migrations
server/evals/           agent quality checks
server/tests/           tests
shared/                 shared types
web/                    website: notes, questions, graph (React)
Dockerfile              image with the API, the bot and the website
```

</details>
