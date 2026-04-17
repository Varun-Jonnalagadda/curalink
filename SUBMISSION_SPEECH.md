# Curalink Submission Speech

## 14-Minute Demo Script

### 0:00 - 0:45 Opening

Hello, my name is Varun, and this is Curalink, an AI-powered medical research assistant prototype built on the MERN stack. The goal of Curalink is not just to behave like a chatbot, but to work as a research and reasoning system that understands a patient’s context, retrieves credible medical evidence, reasons over it with an open-source model workflow, and returns structured, source-backed guidance.

### 0:45 - 1:45 Problem Framing

The core problem we wanted to solve is that medical information is scattered. Patients and caregivers often search in one place for studies, another place for trials, and then still need to manually interpret what those results mean. Existing chatbots can sound polished, but they often produce generic or weakly grounded answers. So the system we designed focuses on three things:

1. Structured understanding of the user’s condition and intent.
2. Deep retrieval from high-quality medical sources.
3. A response layer that is organized, contextual, and source-aware.

### 1:45 - 3:10 Architecture Overview

From an architecture perspective, this is a MERN stack application:

1. React handles the frontend experience, including the patient entry flow, research studio, evidence vault, trial review, and follow-up chat.
2. Express and Node handle the backend orchestration, including query expansion, source retrieval, ranking, context management, and summary generation.
3. MongoDB is optionally used for query logging and long-term observability.
4. The backend integrates PubMed, OpenAlex, and ClinicalTrials.gov.
5. For the reasoning layer, the application is designed around an open-source LLM workflow using Ollama locally, with a graceful fallback if the model is unavailable.

### 3:10 - 4:50 Input Understanding and Query Expansion

One of the key hackathon requirements is structured input understanding. In Curalink, the system accepts both structured and natural queries.

For example, if the user gives:

- Patient name
- Disease of interest
- Additional query
- Location

The system combines that into a stronger research query. Instead of searching only “deep brain stimulation,” it expands toward something like “deep brain stimulation Parkinson’s disease research clinical.”

We also maintain conversation context. So if the first question is about lung cancer and the next question is “Can I take Vitamin D?”, the system recognizes that as a follow-up, retains the disease context, and reruns retrieval around that context instead of answering generically.

### 4:50 - 6:45 Retrieval Pipeline

The retrieval pipeline is intentionally depth-first.

For PubMed:

1. We run an initial search with a broad candidate pool.
2. We fetch a smaller top slice for detail parsing.
3. We extract title, abstract, authors, publication year, PMID, journal, and URL.

For OpenAlex:

1. We search with the expanded query.
2. We pull a relatively broad set.
3. We reconstruct abstracts from the inverted index.
4. We normalize authors, source names, publication year, and links.

For ClinicalTrials.gov:

1. We search by disease or expanded query context.
2. We filter around relevant statuses such as recruiting or active not recruiting.
3. We extract title, status, age range, sex, eligibility criteria, locations, and contact information.

This means the application is not just doing shallow keyword lookup. It first creates a broad evidence pool and then narrows it down.

### 6:45 - 8:05 Ranking and Precision

After retrieval, the system merges the evidence and applies ranking logic.

The main ranking signals are:

1. Query relevance
2. Recency
3. Source credibility
4. Evidence richness, such as the presence of abstract detail

PubMed is prioritized slightly higher in ordering because it is such a core biomedical source, but OpenAlex gives breadth and complements the literature view. The final user-facing result is intentionally trimmed to a digestible set of the top papers and top trial matches.

So the design philosophy is:

Depth first, then precision.

That directly aligns with the hackathon requirement.

### 8:05 - 9:25 LLM Reasoning Layer

For the reasoning layer, the app uses an open-source LLM workflow through Ollama in local mode. The backend sends the model:

1. Patient context
2. Recent conversation history
3. Top publication snippets
4. Top clinical trial snippets
5. A strict prompt that enforces structure and discourages hallucination

The output is constrained into:

1. Condition Overview
2. Key Research Insights
3. Treatment Considerations
4. Relevant Clinical Trials
5. Important Disclaimer

This gives the final answer a much more reliable shape. It is not just free-form text generation. It is retrieval-augmented reasoning with structured output.

### 9:25 - 10:45 Frontend and UX Decisions

On the frontend, I designed the interface to reflect the product logic clearly.

The Research Studio now prioritizes:

1. Search and patient context as the main primary surface
2. Optional patient fields, so users can search quickly without friction
3. Highlighted result states once retrieval finishes
4. Direct landing into AI insights after clicking search

There are also dedicated areas for:

1. Evidence review
2. Trial review
3. Follow-up conversation

This helps the application feel less like a single chat window and more like a real medical research workspace.

### 10:45 - 11:55 Scalability and Trade-Offs

In terms of system design, there are several deliberate trade-offs:

1. Real-time API retrieval keeps the evidence fresh.
2. In-memory context keeps the prototype simple and fast for a hackathon.
3. MongoDB logging creates a path for analytics and future personalization.
4. The ranking logic is currently heuristic-based, but it could be extended with embeddings or hybrid reranking later.

If I were extending this further, I would add:

1. Persistent user sessions
2. Embedding-based reranking
3. Source snippet highlighting
4. Better location-aware trial ranking
5. A production-grade hosted open-source inference layer

### 11:55 - 13:10 Live Demo Walkthrough

For the demo, I would show:

1. Entering a structured patient profile or leaving patient details optional
2. Asking a query such as “Latest treatment for lung cancer”
3. Showing how the app returns a structured AI insight panel
4. Reviewing supporting publications and clinical trials
5. Asking a follow-up like “Can I take Vitamin D?”
6. Showing how the system preserves context and returns a disease-aware answer

That demonstrates the full end-to-end pipeline:

Input understanding to retrieval to ranking to reasoning to presentation.

### 13:10 - 14:00 Closing

To summarize, Curalink is a MERN-based AI medical research assistant prototype that combines deep retrieval, context-aware reasoning, structured output, and a premium workflow-focused interface. The key strength of the system is that it is not trying to be a generic chatbot. It is designed as a research companion that uses evidence intentionally and presents it in a way that is actually useful for users.

Thank you for your time.
