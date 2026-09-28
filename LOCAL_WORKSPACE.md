# Local filesystem workspace

Accord Desk can use either its hosted Cloud storage or a real directory on the machine running the workspace service.

## Start on Windows PowerShell

In the first terminal:

```powershell
cd D:\CursorRepos\Shell4Simu1
$env:NEGOTIATION_WORKSPACE_ALLOWED_ROOT = 'D:\NegotiationWorkspaces'
$env:NEGOTIATION_WORKSPACE_ROOT = 'D:\NegotiationWorkspaces\Default'
npm run workspace:server
```

In the second terminal:

```powershell
cd D:\CursorRepos\Shell4Simu1
npm run dev
```

Open `http://localhost:3000/documents`, choose **Local root**, and click **Choose folder**. Enter any absolute directory at or below `NEGOTIATION_WORKSPACE_ALLOWED_ROOT`. The service creates the selected directory when needed, switches storage immediately, saves the selection for future service restarts, and loads that directory's own document index.

`NEGOTIATION_WORKSPACE_ALLOWED_ROOT` is the security boundary for page-based folder selection. If it is omitted, the initial `NEGOTIATION_WORKSPACE_ROOT` is also the allowed root, so the page can select that directory or one of its subdirectories. Restart the service with a different allowed root to authorize another part of the server filesystem.

The service binds to `127.0.0.1:8787` by default. To serve the interface from another machine, configure `NEGOTIATION_WORKSPACE_HOST`, `NEGOTIATION_WORKSPACE_PORT`, and `NEGOTIATION_WORKSPACE_ORIGINS`, and protect the service with the host firewall or a trusted reverse proxy.

Uploaded originals are written inside the currently selected folder. Its synchronized RAG index is stored at `.accord-desk/index.json`. Changing folders refreshes the document list and RAG source immediately. Deleting a document removes both the original file and its index record.
