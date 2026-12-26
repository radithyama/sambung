# Sambung

Team chat for the desktop that keeps working without a connection and turns what people promise each other into tasks. _Sambung_ is Indonesian for "connect" or "reconnect".

![Sambung while working offline. Unsent messages hang on a dashed thread, and a message has become a suggested task.](docs/offline-light.png)

- **Works offline.** Messages, tasks and search live in SQLite on your computer. Changes wait in line and are sent when you're back.
- **Merges instead of overwriting.** If you change a task's deadline offline while someone renames it, both changes survive.
- **Suggests tasks.** "I'll send the report by Friday" becomes a task with a person and a date. Nothing is created until somebody accepts it.
- **Made for everyone.** English and Indonesian, four text sizes, light and dark, full keyboard use, and automated WCAG 2.2 AA checks on every screen.

Built with Electron, React, TypeScript, SQLite, Fastify, WebSocket and PostgreSQL.

## Try it

You need [Node.js](https://nodejs.org) 22.13 or newer. There is no database to install.

```sh
npm install
npm run build
npm run server
```

Then, in two more terminals, open the app as two different people:

```sh
npm run desktop:sari
npm run desktop:budi
```

Pick a sample account in each window. To see it work:

1. In Budi's window, choose **Work offline** and send a message.
2. In Sari's window, write "Budi, please prepare the demo by Friday" and accept the suggestion.
3. Choose **Go online** in Budi's window. Both sides catch up.

For a recorded demo on a Windows virtual machine, see [docs/windows-vm.md](docs/windows-vm.md).

## How it works

```
Desktop app                                      Server
┌────────────────────────────────────┐           ┌─────────────────────────┐
│ Interface: React, sandboxed        │           │ Fastify + WebSocket     │
│        │ typed, validated bridge   │           │        │                │
│ Main process                       │  events   │ Event log (PostgreSQL)  │
│   LocalStore (SQLite) ◄─ SyncEngine│◄─────────►│        │                │
│   Outbox ───────────────►          │  changes  │ TaskAgent (background)  │
└────────────────────────────────────┘           └─────────────────────────┘
```

**Writing.** A change and the operation describing it are saved in one SQLite transaction, so neither can exist without the other. The interface updates at once. When there is a connection, operations are sent in order. Each has an id, and the server applies an id only once, so sending again after a dropped connection is safe.

**Reading.** The server keeps one numbered event log. Every client remembers the last number it saw and asks for everything after it. Catching up and live delivery use the same code path, so events can't be skipped or arrive out of order.

**Merging.** Messages are only ever added, so they can't conflict. Each field of a task is a last-writer-wins register with a hybrid logical clock timestamp. Merging gives the same result in any order, which a randomised test checks. The app corrects for a wrong computer clock, and the server refuses timestamps far in the future.

**Suggesting.** A background worker reads new messages. With an Anthropic API key it asks Claude, and without one it uses built-in English and Indonesian rules. Chat text is passed as data rather than instructions, replies are validated, and people outside the channel can't be assigned. If this part fails, chat carries on.

### Choices worth explaining

| Choice                                                | Why                                                                                                                         |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Electron's built-in SQLite                            | Nothing to compile, so installing works the same on every system. Node still labels this module experimental.               |
| Loading the conversation in pages, not a virtual list | At most 300 messages are on the page. Text selection and screen readers keep working, and memory stays level.               |
| Embedded PostgreSQL by default                        | The same SQL runs with no setup and on a real server through `DATABASE_URL`.                                                |
| Presence kept in memory                               | One server process is enough for now. Running several would need shared presence and a way to announce events between them. |

## Security

- The interface runs sandboxed, with no Node access, under a strict content security policy. It can't load other sites or open windows.
- Every call from the interface is checked for its origin and its shape in the main process.
- The sign-in token is encrypted with the operating system's key store. Passwords are hashed with scrypt, and the server stores only hashes of tokens.
- Plain `http://` is accepted only for a server on the same computer.
- The server refuses WebSocket connections from web pages, limits sign-in attempts, and checks channel membership on every write.
- Task exports are protected against spreadsheet formula injection.

**Known limits.** The local database is not encrypted, so use disk encryption on shared computers. Messages are not end-to-end encrypted. Signing up, managing channels and attaching files are not built yet.

## Speed

The local database with 100,000 messages in one channel, from `npm run bench` on a 2.1 GHz cloud server:

| Action                 | Median  | 95th percentile |
| ---------------------- | ------- | --------------- |
| Open the conversation  | 0.08 ms | 0.16 ms         |
| Load an older page     | 0.10 ms | 0.25 ms         |
| Search a common word   | 2.9 ms  | 3.0 ms          |
| Search a ticket number | 3.5 ms  | 4.2 ms          |

These are database times only. They don't include drawing on screen or starting the app.

## Task suggestions

`npm run eval:agent` scores the task finder on 50 labelled messages. The built-in rules reach 95% precision and 87% recall. The rules were written with these messages in view, so read the score as a check against getting worse, not as a forecast for new conversations.

## Working on it

| Command                            | Does                                                                |
| ---------------------------------- | ------------------------------------------------------------------- |
| `npm run desktop`                  | Opens the app and reloads as you edit                               |
| `npm run check`                    | Formatting, lint, types, unit and integration tests                 |
| `npm run test:e2e`                 | Runs the real app: two people, offline merging, accessibility       |
| `npm run seed:history -- 100000`   | Adds a long conversation to the sample data (stop the server first) |
| `npm run dist -w @sambung/desktop` | Builds an installer for the system you're on                        |

```
packages/shared   Protocol, validation, clocks and merging, used by both sides
apps/server       Sign-in, event log, delivery, task finder
apps/desktop      src/main      SQLite, sync, windows, notifications, links
                  src/preload   The only door between the two
                  src/renderer  The interface
```

Server settings are listed in [apps/server/.env.example](apps/server/.env.example). For a real deployment, set `NODE_ENV=production` and `DATABASE_URL`, and put the server behind HTTPS.

### Releasing

Push a tag such as `v0.1.0`. GitHub builds the installers into a draft release, and installed copies update once you publish it. This needs a public repository. The installers aren't code-signed, so Windows shows a warning, and automatic updates on macOS need an Apple Developer certificate.

## License

[MIT](LICENSE)
