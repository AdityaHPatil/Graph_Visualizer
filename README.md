# Graph Visualizer

An interactive full-stack graph visualization and analysis web application built with **React**, **Cytoscape.js**, **Express**, **PostgreSQL**, **Neo4j**, and a **FastAPI / Leiden** community detection microservice.

> **Upcoming — Agentic AI Integration:** Agentic AI capabilities are actively being integrated into this project to enable intelligent, tool-assisted graph exploration and reasoning. An initial controller scaffold is already in place under `graph-visualizer/src/controllers/agentController.js` (using the `openai` SDK for OpenAI-compatible / Ollama models, tool calling, and Server-Sent Events streaming), with deeper agentic workflows and UI integration planned next.

---

## Features

- **Interactive Graph Editor** — Create, edit, inspect, and visualize directed/weighted graphs with Cytoscape.js.
- **Graph Algorithms** — Built-in implementations in `graph-visualizer/src/algorithms/`:
  - Adjacency List construction
  - Breadth-First Search (BFS)
  - Depth-First Search (DFS)
  - Dijkstra's Shortest Path
  - Kruskal's Minimum Spanning Tree (MST)
  - Tarjan's Algorithm
- **Authentication & Persistence** — User signup/login/logout with bcrypt hashing and HTTP-only JWT cookies backed by **PostgreSQL**, plus graph storage, ownership sharing, and revision history in **Neo4j**.
- **Collaborative Graph Proposal Workflow**:
  1. Save a graph and click **Export proposal JSON** (records the source graph ID and revision).
  2. Collaborators import it via **Load JSON as independent copy**, make edits, and export their updated proposal.
  3. With the original graph loaded, click **Review returned proposal** to inspect individual changes and preview selected edits.
  4. Click **Apply selected changes** to persist the approved changes as a new graph revision.
  - Vertex and edge IDs use UUIDs; older saved graphs are migrated automatically when first loaded.
- **Leiden Community Detection** — Local Python FastAPI microservice using `leidenalg` and `python-igraph` with the directed modularity objective (requires positive edge weights).
- **Agentic AI (In Progress / Planned)** — Read-only selection analysis via LLM tool calling and streaming SSE responses (`agentController.js`), paving the way for multi-step agentic graph reasoning, Q&A, and assisted analysis directly inside the visualizer.

---

## Project Structure

```text
Graph_Visualizer/
├── README.md
└── graph-visualizer/
    ├── db/
    │   ├── index.js               # PostgreSQL pool configuration
    │   └── neo4j.js               # Neo4j driver configuration
    ├── leiden_service/
    │   ├── main.py                # FastAPI Leiden community detection service
    │   ├── requirements.txt       # Python dependencies
    │   └── test_main.py           # Tests for the Leiden service
    ├── server/
    │   └── server.js              # Express API entry point
    ├── src/
    │   ├── algorithms/            # BFS, DFS, Dijkstra, Kruskal, Tarjan, adjacency list
    │   ├── components/            # Graph canvas, controls, header, auth form
    │   ├── constants/             # App configuration constants
    │   ├── controllers/           # Auth, graph, community, and agent controllers
    │   ├── hooks/                 # useAuth, useGraph
    │   ├── middleware/            # requireAuth middleware
    │   ├── routes/                # authRoutes, graphRoutes
    │   └── utils/                 # Auth helpers, graph proposal review logic & tests
    ├── package.json
    └── vite.config.js
```

---

## Tech Stack

- **Frontend:** React 19, Vite 8, Cytoscape.js
- **Backend:** Node.js, Express 5, `jsonwebtoken`, `bcryptjs`, `cookie-parser`, `dotenv`
- **Databases:** PostgreSQL (`pg`), Neo4j (`neo4j-driver`)
- **Community Detection Service:** Python 3.12, FastAPI, Uvicorn, `python-igraph`, `leidenalg`
- **AI / Agentic Layer (In Progress):** `openai` SDK (supports OpenAI-compatible and Ollama endpoints) with tool calling and SSE streaming

---

## Getting Started

### Prerequisites

- Node.js (with npm)
- Python 3.12 (for the Leiden community detection service)
- PostgreSQL instance
- Neo4j instance
- *(Optional, for upcoming Agentic AI features)* Ollama or an OpenAI-compatible API endpoint

### 1. Install Node Dependencies

```powershell
cd graph-visualizer
npm install
```

### 2. Configure Environment Variables

Create `graph-visualizer/.env` with your local settings:

```env
# Server
PORT=5000
JWT_SECRET=your_jwt_secret

# PostgreSQL (authentication)
DB_USER=your_pg_user
DB_HOST=localhost
DB_NAME=your_db_name
DB_PASSWORD=your_pg_password
DB_PORT=5432

# Neo4j (graph persistence)
NEO4J_URI=bolt://localhost:7687
NEO4J_USERNAME=neo4j
NEO4J_PASSWORD=your_neo4j_password
NEO4J_DATABASE=neo4j

# Leiden community detection service (optional; defaults to http://127.0.0.1:8000)
LEIDEN_API_URL=http://127.0.0.1:8000

# Agentic AI (for upcoming integration)
OLLAMA_MODEL=your_model_name
OPENAI_API_KEY=your_api_key
OPENAI_API_BASE_URL=http://localhost:11434/v1
```

### 3. Set Up and Run the Leiden Service

```powershell
cd graph-visualizer\leiden_service
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

### 4. Run the Backend API and Frontend Dev Server

In two separate terminals from `graph-visualizer/`:

```powershell
# Terminal 1: Express API (http://localhost:5000)
npm run server

# Terminal 2: Vite frontend (proxies /api to http://localhost:5000)
npm run dev
```

Sign in and click **Find communities** above the graph canvas to run Leiden community detection on the current graph.

---

## API Overview

### Auth Routes

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/auth/signup` | Register a new user |
| `POST` | `/api/auth/login` | Sign in and set auth cookie |
| `GET` | `/api/auth/me` | Get the current authenticated user |
| `POST` | `/api/auth/logout` | Clear auth cookie |

### Graph Routes *(Authenticated)*

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/graphs` | Save a new graph |
| `GET` | `/api/graphs/:id` | Load a saved graph by ID |
| `PUT` | `/api/graphs/:id` | Update an existing graph (new revision) |
| `POST` | `/api/graphs/:id/owners` | Share graph ownership with another user |
| `POST` | `/api/graphs/communities` | Detect communities via the Leiden service |

---

## Roadmap

- [ ] Wire the streaming Agentic AI endpoint and frontend panel for interactive subgraph Q&A
- [ ] Expand agent tools beyond degree analysis to support richer graph algorithms and multi-step reasoning
- [ ] Connect community detection results and graph proposal review with AI-assisted summaries
