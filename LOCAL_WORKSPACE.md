# Local filesystem workspace

Accord Desk can use either its hosted Cloud storage or a real directory on the machine running the workspace service.

## Start on Windows PowerShell

In the first terminal:

```powershell
cd D:\CursorRepos\Shell4Simu1
$env:NEGOTIATION_WORKSPACE_ROOT = 'D:\NegotiationWorkspace'
npm run workspace:server
```

In the second terminal:

```powershell
cd D:\CursorRepos\Shell4Simu1
npm run dev
```

Open `http://localhost:3000/documents` and choose **Local root** from the workspace selector.

The service binds to `127.0.0.1:8787` by default. To serve the interface from another machine, configure `NEGOTIATION_WORKSPACE_HOST`, `NEGOTIATION_WORKSPACE_PORT`, and `NEGOTIATION_WORKSPACE_ORIGINS`, and protect the service with the host firewall or a trusted reverse proxy.

Uploaded originals are written inside `NEGOTIATION_WORKSPACE_ROOT`. The synchronized RAG index is stored at `.accord-desk/index.json` inside that root. Deleting a document removes both the original file and its index record.
