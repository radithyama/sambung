# Recording a demo on a Windows VM

## Create the VM

In Google Cloud, create a Compute Engine VM:

- **Image:** Windows Server, a version with **Desktop Experience** (not Core)
- **Size:** 4 vCPUs and 16 GB of memory
- **Firewall:** allow RDP (port 3389) only from your own IP address

Windows VMs need a paid billing account and cost extra for the licence. **Stop the VM whenever you aren't using it.**

Set a Windows password from the VM's page, then connect with Remote Desktop.

## Install

1. Install [Git](https://git-scm.com/download/win) and [Node.js 24 LTS](https://nodejs.org).
2. In PowerShell:

```powershell
git clone https://github.com/radithyama/sambung
cd sambung
npm install
npm run build
npm run server
```

If PowerShell says that running scripts is disabled, use Command Prompt instead.

Leave the server running. It listens only on this computer, so no firewall change is needed.

## Open two people side by side

In two more windows, both in the `sambung` folder:

```powershell
npm run desktop:sari
npm run desktop:budi
```

Choose **Sari Wulandari** in one and **Budi Santoso** in the other. Press Windows + Left arrow and Windows + Right arrow to place them side by side.

In a narrow window the task list closes to leave room for the conversation. The **Tasks** button opens it, and the green **Task** label under a message opens that task directly.

**Don't turn off the VM's network to show offline work.** You would lose your own connection to it. Use **Work offline** in the app.

## What to record (about 90 seconds)

| Time    | Show                                                                                                                                                                                                      |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0–10 s  | Both windows, and one sentence: "Chat that works offline and turns promises into tasks."                                                                                                                  |
| 10–20 s | Type in Budi's window. Sari sees "Budi is typing…" and then the message.                                                                                                                                  |
| 20–35 s | As Sari, write "Budi, please prepare the demo by Friday". Choose **Create task**.                                                                                                                         |
| 35–60 s | As Budi, choose **Work offline**, send a message, then click the green **Task** label and change the date. As Sari, click the same label and rename the task. Choose **Go online**. Both changes survive. |
| 60–70 s | Press Ctrl + K, search for "invoice", and open the result.                                                                                                                                                |
| 70–80 s | In Settings, switch the language, the text size and dark mode.                                                                                                                                            |
| 80–90 s | The repository page.                                                                                                                                                                                      |

Record on your own computer rather than inside the VM, because the video will be smoother. Measure speed on a physical computer: a VM without a graphics card feels slower than the app is.

To start again with fresh sample data, stop the server, delete `apps/server/data`, and use **Settings**, then **Sign out**, in both windows.

## Showing notifications and links

These need the installed app, because Windows ties them to an installed program.

1. Run `npm run dist -w @sambung/desktop`, then open the `.exe` in `apps\desktop\release`.
2. Windows warns that the publisher is unknown, because the installer isn't signed. Choose **More info**, then **Run anyway**.
3. Sign in as Sari in the installed app, and use `npm run desktop:budi` for Budi.
4. Minimise Sari's window and send a message as Budi. Click the notification to open that message.
