# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

## Graph proposal workflow

1. Save a graph and choose **Export proposal JSON**. The file records the source graph ID and revision.
2. A collaborator chooses **Load JSON as independent copy**, edits the graph, and exports the updated proposal file. Saving their copy creates a separate graph under their account.
3. Keep the matching original graph loaded in the workspace, then choose **Review returned proposal**. The app checks the proposal's source graph and revision, shows individual changes, and previews selected changes. Review requires the original graph to already be loaded in the current app session.
4. Choose **Apply selected changes** to save the approved result as a new graph revision.

Vertex and edge IDs are UUIDs; labels are the names shown in the editor. Older saved graphs are migrated to UUID IDs the first time they are loaded.

For local development, run `npm run server` and `npm run dev` in separate terminals. Vite forwards `/api` requests to the backend at `http://localhost:5000`.

## Leiden community detection

Community detection runs in a local FastAPI service using `leidenalg` and `python-igraph`. The authenticated Node API forwards the current directed, weighted graph to it. Leiden uses the directed modularity objective; edge weights must be positive.

Create and install the Python environment from PowerShell:

```powershell
cd leiden_service
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

Keep that service running, then start `npm run server` and `npm run dev` in two other terminals. Sign in and click **Find communities** above the graph canvas. The service defaults to `http://127.0.0.1:8000`; set `LEIDEN_API_URL` in the root `.env` only if you host it elsewhere.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
