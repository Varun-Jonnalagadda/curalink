import React, { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import "./App.css";

const API_BASE =
  process.env.REACT_APP_API_BASE
  || (window.location.hostname === "localhost" ? "http://localhost:5000" : "");

const NAV_ITEMS = [
  { key: "home", label: "Overview", hash: "#/" },
  { key: "workspace", label: "Research Studio", hash: "#/workspace" },
  { key: "evidence", label: "Evidence Vault", hash: "#/evidence" },
  { key: "trials", label: "Trial Match", hash: "#/trials" }
];

const QUICK_QUERIES = [
  "Latest treatments",
  "Clinical trials near me",
  "Surgery vs medication",
  "Biomarkers and progression",
  "Lifestyle changes with evidence"
];

const FEATURE_CARDS = [
  {
    eyebrow: "Research-first",
    title: "PubMed, OpenAlex, and active trials in one flow",
    body: "Blend literature retrieval, trial discovery, and AI synthesis without hopping between tools."
  },
  {
    eyebrow: "Personalized",
    title: "Patient-aware answers that keep context alive",
    body: "Capture age, condition, and geography once, then keep follow-up answers grounded in that profile."
  },
  {
    eyebrow: "Decision-ready",
    title: "A polished workspace for clinicians and families",
    body: "Readable summaries, source cards, and trial details stay organized in a premium interface."
  }
];

const METRICS = [
  { value: "100", label: "PubMed candidates scanned" },
  { value: "50", label: "OpenAlex papers ranked" },
  { value: "50", label: "Trial records checked" }
];

const TRUST_POINTS = [
  "Structured summaries tied to retrieved papers",
  "Separate spaces for insights, evidence, and trial review",
  "Fast follow-up chat that preserves disease context"
];

const INITIAL_PATIENT = {
  name: "",
  age: "",
  disease: "",
  location: ""
};

function getRouteFromHash(hash) {
  const normalized = (hash || "#/").replace(/^#/, "") || "/";

  switch (normalized) {
    case "/workspace":
      return "workspace";
    case "/evidence":
      return "evidence";
    case "/trials":
      return "trials";
    default:
      return "home";
  }
}

function navigateTo(hash) {
  if (window.location.hash !== hash) {
    window.location.hash = hash;
  }
}

function parseSummary(content = "") {
  if (!content.trim()) return [];

  const lines = content.split(/\r?\n/);
  const sections = [];
  let current = null;

  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    if (trimmed.startsWith("## ")) {
      current = {
        title: trimmed.replace(/^##\s+/, ""),
        blocks: []
      };
      sections.push(current);
      return;
    }

    const bulletMatch = trimmed.match(/^[-*]\s+(.*)$/) || trimmed.match(/^•\s+(.*)$/);
    const numberedMatch = trimmed.match(/^\d+\.\s+(.*)$/);

    if (!current) {
      current = { title: "Summary", blocks: [] };
      sections.push(current);
    }

    if (bulletMatch || numberedMatch) {
      const text = (bulletMatch || numberedMatch)[1];
      const lastBlock = current.blocks[current.blocks.length - 1];

      if (lastBlock?.type === "list") {
        lastBlock.items.push(text);
      } else {
        current.blocks.push({ type: "list", items: [text] });
      }
      return;
    }

    current.blocks.push({ type: "paragraph", text: trimmed });
  });

  return sections;
}

function formatSummaryStat(data) {
  if (!data?.query) {
    return "Ready for a new search";
  }

  return `${(data.publications || []).length} publications and ${(data.clinicalTrials || []).length} trials surfaced`;
}

function SourceAttributionList({ items = [] }) {
  if (!items.length) return null;

  return (
    <div className="source-attribution-list">
      <div className="source-attribution-header">
        <span className="search-highlight-label">Source attribution</span>
        <strong>Evidence behind the current answer</strong>
      </div>
      <div className="source-attribution-grid">
        {items.map((item) => (
          <article key={`${item.title}-${item.url}`} className="source-attribution-card">
            <h4>{item.title}</h4>
            <p>{item.authors} • {item.year} • {item.platform}</p>
            <p>{item.supportingSnippet}</p>
            {item.url && (
              <a href={item.url} target="_blank" rel="noreferrer" className="source-link">
                Open source
              </a>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

function App() {
  const [route, setRoute] = useState(() => getRouteFromHash(window.location.hash));
  const [patient, setPatient] = useState(INITIAL_PATIENT);
  const [query, setQuery] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [data, setData] = useState({});
  const [summary, setSummary] = useState("");
  const [loading, setLoading] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [chatHistory, setChatHistory] = useState([]);
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState("insights");
  const [statusMessage, setStatusMessage] = useState("Enter a research question to begin a new evidence session.");
  const chatEndRef = useRef(null);
  const resultsRef = useRef(null);

  useEffect(() => {
    const syncRoute = () => setRoute(getRouteFromHash(window.location.hash));
    window.addEventListener("hashchange", syncRoute);
    syncRoute();

    if (!window.location.hash) {
      navigateTo("#/");
    }

    return () => window.removeEventListener("hashchange", syncRoute);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatHistory, loading]);

  const publications = data.publications || [];
  const trials = data.clinicalTrials || [];
  const pubmed = publications.filter((item) => item.source === "PubMed");
  const openalex = publications.filter((item) => item.source === "OpenAlex");
  const summarySections = useMemo(() => parseSummary(summary), [summary]);

  const workspaceStats = useMemo(
    () => [
      { label: "Condition", value: data.context?.disease || patient.disease || "Awaiting input" },
      { label: "Search Depth", value: data.expandedQuery || "No query issued yet" },
      { label: "Research Yield", value: formatSummaryStat(data) }
    ],
    [data, patient.disease]
  );

  const handleFieldChange = (field, value) => {
    setPatient((current) => ({
      ...current,
      [field]: value
    }));
  };

  const handleSearch = async () => {
    if (!query.trim()) return;

    setLoading(true);
    setSearchLoading(true);
    setStatusMessage("Running a deep evidence scan across literature and clinical trials.");

    const baseHistory = [{ role: "user", content: query.trim() }];

    try {
      const res = await axios.post(`${API_BASE}/api/query`, {
        query: query.trim(),
        patient
      });

      setData(res.data);
      setSummary(res.data.summary);
      setChatHistory([...baseHistory, { role: "ai", content: res.data.summary }]);
      setActiveWorkspaceTab("insights");
      setStatusMessage("Research session ready.");
      navigateTo("#/workspace");
      requestAnimationFrame(() => {
        resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    } catch (error) {
      const message =
        error.response?.data?.error
        || error.response?.data?.detail
        || error.message
        || "Research session failed.";
      setStatusMessage(`Research session failed: ${message}`);
    } finally {
      setLoading(false);
      setSearchLoading(false);
    }
  };

  const handleFollowUp = async () => {
    const nextMessage = chatInput.trim();
    if (!nextMessage) return;

    const optimisticHistory = [...chatHistory, { role: "user", content: nextMessage }];
    setChatInput("");
    setChatHistory(optimisticHistory);
    setLoading(true);
    setStatusMessage("Extending the current research context with your follow-up.");

    try {
      const res = await axios.post(`${API_BASE}/api/query`, {
        query: nextMessage,
        patient
      });

      setData(res.data);
      setSummary(res.data.summary);
      setChatHistory([...optimisticHistory, { role: "ai", content: res.data.summary }]);
      setStatusMessage("Follow-up complete.");
    } catch (error) {
      const message =
        error.response?.data?.error
        || error.response?.data?.detail
        || error.message
        || "Unknown error";
      setChatHistory([
        ...optimisticHistory,
        {
          role: "ai",
          content: `I could not process that follow-up. ${message}`
        }
      ]);
      setStatusMessage(`Follow-up failed: ${message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickQuery = (label) => {
    const nextQuery = `${label} for ${patient.disease || "the patient"}`;
    setQuery(nextQuery);
    navigateTo("#/workspace");
  };

  const handleReset = async () => {
    try {
      await axios.post(`${API_BASE}/api/reset`);
    } catch (error) {
      // Local reset is enough even if the server reset fails.
    }

    setPatient(INITIAL_PATIENT);
    setQuery("");
    setChatInput("");
    setData({});
    setSummary("");
    setChatHistory([]);
    setActiveWorkspaceTab("insights");
    setStatusMessage("Session cleared. You can start a fresh patient workflow.");
    navigateTo("#/");
  };

  return (
    <div className="shell">
      <div className="shell-glow shell-glow-left" />
      <div className="shell-glow shell-glow-right" />

      <header className="topbar">
        <button className="brand" onClick={() => navigateTo("#/")} type="button">
          <span className="brand-mark">
            <LogoMark />
          </span>
          <span className="brand-copy">
            <strong>Curalink</strong>
            <span>Clinical research intelligence</span>
          </span>
        </button>

        <nav className="topnav" aria-label="Primary">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`topnav-link ${route === item.key ? "active" : ""}`}
              onClick={() => navigateTo(item.hash)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="topbar-actions">
          <div className="status-pill">
            <span className="status-dot" />
            {loading ? "Research in progress" : "Workspace online"}
          </div>
          <button type="button" className="ghost-button" onClick={handleReset}>
            Reset Session
          </button>
        </div>
      </header>

      <main className="page">
        {route === "home" && (
          <HomePage
            patient={patient}
            onStart={() => navigateTo("#/workspace")}
            onQuickQuery={handleQuickQuery}
          />
        )}

        {route === "workspace" && (
          <WorkspacePage
            patient={patient}
            query={query}
            loading={loading}
            searchLoading={searchLoading}
            data={data}
            summarySections={summarySections}
            activeTab={activeWorkspaceTab}
            setActiveTab={setActiveWorkspaceTab}
            statusMessage={statusMessage}
            resultsRef={resultsRef}
            chatInput={chatInput}
            setChatInput={setChatInput}
            chatHistory={chatHistory}
            chatEndRef={chatEndRef}
            workspaceStats={workspaceStats}
            onPatientChange={handleFieldChange}
            onQueryChange={setQuery}
            onSearch={handleSearch}
            onFollowUp={handleFollowUp}
            onQuickQuery={handleQuickQuery}
          />
        )}

        {route === "evidence" && (
          <EvidencePage
            summary={summary}
            summarySections={summarySections}
            pubmed={pubmed}
            openalex={openalex}
            onExploreWorkspace={() => navigateTo("#/workspace")}
          />
        )}

        {route === "trials" && (
          <TrialsPage
            patient={patient}
            trials={trials}
            onOpenWorkspace={() => navigateTo("#/workspace")}
          />
        )}
      </main>

      <footer className="footer">
        <div>
          <p className="footer-title">Built for a calmer research workflow.</p>
          <p className="footer-copy">
            Premium UI upgrade for your Curalink React and Express app, keeping your current retrieval pipeline intact.
          </p>
        </div>
        <div className="footer-meta">
          {METRICS.map((metric) => (
            <div key={metric.label} className="footer-metric">
              <strong>{metric.value}</strong>
              <span>{metric.label}</span>
            </div>
          ))}
        </div>
      </footer>
    </div>
  );
}

function HomePage({ patient, onStart, onQuickQuery }) {
  return (
    <div className="home-page">
      <section className="hero-card">
        <div className="hero-copy">
          <div className="eyebrow">Premium Medical Research Workspace</div>
          <h1>Clinical-grade search with an AI research assistant.</h1>
          <p>
            Upgrade your original flow into a smoother, more confident product with a landing page, guided
            research studio, evidence vault, and trial matching view.
          </p>
          <div className="hero-actions">
            <button type="button" className="primary-button" onClick={onStart}>
              Open Research Studio
            </button>
            <button type="button" className="secondary-button" onClick={() => onQuickQuery("Latest treatments")}>
              Load Example Query
            </button>
          </div>
          <div className="hero-trust">
            {TRUST_POINTS.map((point) => (
              <div key={point} className="trust-row">
                <span className="trust-dot" />
                <span>{point}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="hero-panel">
          <div className="glass-card">
            <div className="glass-header">
              <span>Session Preview</span>
              <span>{patient.name || "No active patient"}</span>
            </div>
            <div className="preview-grid">
              <PreviewStat label="Patient" value={patient.name || "Awaiting profile"} />
              <PreviewStat label="Condition" value={patient.disease || "Awaiting condition"} />
              <PreviewStat label="Location" value={patient.location || "Not specified"} />
              <PreviewStat label="Follow-up" value="Persistent context" />
            </div>
          </div>

          <div className="spotlight-card">
            <div className="spotlight-top">
              <span className="spotlight-kicker">Flow Architecture</span>
              <span className="spotlight-badge">4 pages</span>
            </div>
            <div className="spotlight-steps">
              <FlowStep label="01" title="Capture patient profile" />
              <FlowStep label="02" title="Run query with AI synthesis" />
              <FlowStep label="03" title="Review evidence and trials" />
              <FlowStep label="04" title="Continue follow-up chat" />
            </div>
          </div>
        </div>
      </section>

      <section className="feature-grid">
        {FEATURE_CARDS.map((card) => (
          <article key={card.title} className="feature-card">
            <span className="feature-eyebrow">{card.eyebrow}</span>
            <h2>{card.title}</h2>
            <p>{card.body}</p>
          </article>
        ))}
      </section>
    </div>
  );
}

function WorkspacePage({
  patient,
  query,
  loading,
  searchLoading,
  data,
  summarySections,
  activeTab,
  setActiveTab,
  statusMessage,
  resultsRef,
  chatInput,
  setChatInput,
  chatHistory,
  chatEndRef,
  workspaceStats,
  onPatientChange,
  onQueryChange,
  onSearch,
  onFollowUp,
  onQuickQuery
}) {
  const publications = data.publications || [];
  const trials = data.clinicalTrials || [];
  const hasResults = Boolean(data.query);

  return (
    <div className="workspace-page">
      <section className="workspace-header">
        <div>
          <div className="eyebrow">Research Studio</div>
          <h1>Research Studio</h1>
        </div>
        <div className="workspace-status-card">
          <span className="workspace-status-label">Session status</span>
          <p>{statusMessage}</p>
        </div>
      </section>

      <section className="studio-priority-shell">
        <div className="studio-intake">
          <div className="command-panel">
            <div className="command-panel-copy">
              <span className="command-kicker">Primary workflow</span>
              <h2>Search and patient entry are the main event.</h2>
              <p>
                Capture the patient profile, disease, and research intent in one premium command surface so the
                whole prototype immediately communicates structured input and intelligent query expansion.
              </p>
            </div>

            <label className="field field-command">
              <span>Research question</span>
              <textarea
                rows={4}
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder="Deep brain stimulation outcomes for Parkinson's disease, plus active trials near Toronto"
              />
            </label>

            <div className="chip-row chip-row-wide">
              {QUICK_QUERIES.map((item) => (
                <button key={item} type="button" className="chip-button" onClick={() => onQuickQuery(item)}>
                  {item}
                </button>
              ))}
            </div>

            <div className="command-actions">
              <button
                type="button"
                className={`primary-button ${searchLoading ? "loading-state" : ""}`}
                onClick={onSearch}
                disabled={loading}
              >
                {searchLoading ? (
                  <span className="button-loader-wrap">
                    <LoadingSigil variant="button" />
                    Running Deep Retrieval...
                  </span>
                ) : (
                  "Run Research Session"
                )}
              </button>
              <div className="command-note">
                Expands intent with disease context, then scans publications and clinical trials.
              </div>
            </div>

            {searchLoading && (
              <div className="research-loader-panel">
                <div className="research-loader-visual">
                  <LoadingSigil large variant="panel" />
                </div>
                <div className="research-loader-copy">
                  <span className="search-highlight-label">Curalink is researching</span>
                  <strong>Expanding your query, scanning publications, and matching clinical trials.</strong>
                  <p>OpenAlex, PubMed, and ClinicalTrials.gov are being merged into a single ranked research view.</p>
                </div>
              </div>
            )}
          </div>

          <aside className="patient-panel panel-card">
            <div className="panel-heading">
              <h2>Patient Context</h2>
              <p>Optional fields that enrich personalization, follow-up context, and trial relevance.</p>
            </div>

            <div className="field-grid">
              <label className="field">
                <span>Full name</span>
                <input
                  value={patient.name}
                  onChange={(event) => onPatientChange("name", event.target.value)}
                  placeholder="John Smith"
                />
              </label>
              <label className="field">
                <span>Age</span>
                <input
                  type="number"
                  value={patient.age}
                  onChange={(event) => onPatientChange("age", event.target.value)}
                  placeholder="54"
                />
              </label>
              <label className="field field-full">
                <span>Disease of interest</span>
                <input
                  value={patient.disease}
                  onChange={(event) => onPatientChange("disease", event.target.value)}
                  placeholder="Parkinson's disease"
                />
              </label>
              <label className="field field-full">
                <span>Location</span>
                <input
                  value={patient.location}
                  onChange={(event) => onPatientChange("location", event.target.value)}
                  placeholder="Toronto, Canada"
                />
              </label>
            </div>
          </aside>
        </div>
      </section>

      <section ref={resultsRef} className="workspace-layout workspace-results-layout">
        <section className="results-panel">
          <div className="stats-row">
            {workspaceStats.map((stat) => (
              <article key={stat.label} className={`stat-card ${hasResults ? "stat-card-active" : ""}`}>
                <span>{stat.label}</span>
                <strong>{stat.value}</strong>
              </article>
            ))}
          </div>

          <div className={`results-shell ${hasResults ? "results-shell-active" : ""}`}>
            <div className="results-header">
              <div>
                <h2>Workspace Output</h2>
                <p>{data.query || "No query has been sent yet. Your next run will populate the workspace."}</p>
              </div>
              <div className="results-counts">
                <span>{publications.length} sources</span>
                <span>{trials.length} trials</span>
              </div>
            </div>

            {hasResults && (
              <div className="search-highlight-banner">
                <span className="search-highlight-label">Active query</span>
                <strong>{data.query}</strong>
              </div>
            )}

            <div className="tab-row">
              {[
                { key: "insights", label: "AI Narrative" },
                { key: "sources", label: "Top Sources" },
                { key: "chat", label: "Follow-up Chat" }
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`tab-button ${activeTab === item.key ? "active" : ""}`}
                  onClick={() => setActiveTab(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {activeTab === "insights" && (
              <div className="narrative-panel">
                {summarySections.length > 0 ? (
                  <>
                    <SummarySections sections={summarySections} />
                    <SourceAttributionList items={data.sourceAttribution || []} />
                  </>
                ) : (
                  <EmptyState
                    title="No insights yet"
                    body="Run a research session to generate the AI overview, key insights, and treatment considerations."
                  />
                )}
              </div>
            )}

            {activeTab === "sources" && (
              <div className="sources-grid">
                {publications.length > 0 ? (
                  publications.slice(0, 6).map((publication, index) => (
                    <PublicationCard key={`${publication.title}-${index}`} pub={publication} />
                  ))
                ) : (
                  <EmptyState
                    title="No evidence loaded"
                    body="Your next query will populate PubMed and OpenAlex cards here."
                  />
                )}
              </div>
            )}

            {activeTab === "chat" && (
              <div className="chat-panel">
                <div className="chat-history">
                  {chatHistory.length > 0 ? (
                    chatHistory.map((message, index) => (
                      <ChatMessage key={`${message.role}-${index}`} message={message} />
                    ))
                  ) : (
                    <EmptyState
                      title="No follow-up thread yet"
                      body="Once a result is generated, you can continue the conversation here."
                    />
                  )}

                  {loading && (
                    <div className="chat-bubble chat-bubble-ai chat-loading">
                      <span />
                      <span />
                      <span />
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>

                <div className="chat-composer">
                  <input
                    value={chatInput}
                    onChange={(event) => setChatInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !loading) {
                        onFollowUp();
                      }
                    }}
                    placeholder="Ask a follow-up question"
                  />
                  <button type="button" className="primary-button" onClick={onFollowUp} disabled={loading}>
                    Send
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </section>
    </div>
  );
}

function EvidencePage({ summary, summarySections, pubmed, openalex, onExploreWorkspace }) {
  const hasContent = Boolean(summary) || pubmed.length > 0 || openalex.length > 0;

  return (
    <div className="stack-page">
      <section className="section-heading">
        <div>
          <div className="eyebrow">Evidence Vault</div>
          <h1>Review literature</h1>
        </div>
        <button type="button" className="secondary-button" onClick={onExploreWorkspace}>
          Back to Workspace
        </button>
      </section>

      {!hasContent && (
        <EmptyState
          title="No research loaded yet"
          body="Run a session from the Research Studio and the evidence vault will fill with your top-ranked papers."
        />
      )}

      {summarySections.length > 0 && (
        <section className="vault-summary">
          <div className="vault-summary-top">
            <span>Executive summary</span>
            <strong>AI synthesis of retrieved evidence</strong>
          </div>
          <SummarySections sections={summarySections.slice(0, 2)} compact />
        </section>
      )}

      <section className="vault-columns">
        <div className="vault-column">
          <div className="vault-column-header">
            <h2>PubMed</h2>
            <span>{pubmed.length} results</span>
          </div>
          <div className="vault-list">
            {pubmed.length > 0 ? pubmed.map((item, index) => <PublicationCard key={`pubmed-${index}`} pub={item} />) : <EmptyState title="No PubMed results" body="The current session did not return PubMed records." small />}
          </div>
        </div>

        <div className="vault-column">
          <div className="vault-column-header">
            <h2>OpenAlex</h2>
            <span>{openalex.length} results</span>
          </div>
          <div className="vault-list">
            {openalex.length > 0 ? openalex.map((item, index) => <PublicationCard key={`openalex-${index}`} pub={item} />) : <EmptyState title="No OpenAlex results" body="The current session did not return OpenAlex records." small />}
          </div>
        </div>
      </section>
    </div>
  );
}

function TrialsPage({ patient, trials, onOpenWorkspace }) {
  return (
    <div className="stack-page">
      <section className="section-heading">
        <div>
          <div className="eyebrow">Trial Match</div>
          <h1>Clinical trial review</h1>
        </div>
        <button type="button" className="secondary-button" onClick={onOpenWorkspace}>
          Open Research Studio
        </button>
      </section>

      <section className="trial-hero">
        <div className="trial-hero-card">
          <span className="trial-hero-label">Active patient</span>
          <h2>{patient.name || "No patient profile loaded"}</h2>
          <p>
            {patient.disease || "Condition pending"}{patient.location ? ` in ${patient.location}` : ""}
          </p>
        </div>
        <div className="trial-checklist">
          <h3>Trial review checklist</h3>
          <ul>
            <li>Confirm location suitability and travel burden.</li>
            <li>Check age range, sex, and eligibility text.</li>
            <li>Use the contact block for next-step outreach.</li>
          </ul>
        </div>
      </section>

      <div className="trial-grid">
        {trials.length > 0 ? (
          trials.map((trial, index) => <TrialCard key={`${trial.nctId}-${index}`} trial={trial} />)
        ) : (
          <EmptyState
            title="No trials available yet"
            body="Once your search finds active trials, they will appear here in a dedicated premium review layout."
          />
        )}
      </div>
    </div>
  );
}

function SummarySections({ sections, compact = false }) {
  return (
    <div className={`summary-sections ${compact ? "compact" : ""}`}>
      {sections.map((section) => (
        <article key={section.title} className="summary-card">
          <h3>{section.title}</h3>
          {section.blocks.map((block, index) =>
            block.type === "list" ? (
              <ul key={`${section.title}-list-${index}`}>
                {block.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : (
              <p key={`${section.title}-paragraph-${index}`}>{block.text}</p>
            )
          )}
        </article>
      ))}
    </div>
  );
}

function PublicationCard({ pub }) {
  const [expanded, setExpanded] = useState(false);
  const abstract = pub.abstract || "No abstract available";
  const preview = abstract.length > 220 && !expanded ? `${abstract.slice(0, 220)}...` : abstract;

  return (
    <article className="publication-card">
      <div className="publication-top">
        <span className={`badge ${pub.source === "PubMed" ? "badge-blue" : "badge-green"}`}>{pub.source}</span>
        <span className="publication-year">{pub.year || "Recent"}</span>
      </div>
      <h3>{pub.title}</h3>
      {pub.authors && <p className="meta-line">{pub.authors}</p>}
      {pub.journal && <p className="meta-line muted">{pub.journal}</p>}
      <p className="abstract-copy">{preview}</p>
      <div className="card-actions">
        {abstract.length > 220 && (
          <button type="button" className="text-button" onClick={() => setExpanded((value) => !value)}>
            {expanded ? "Show less" : "Read more"}
          </button>
        )}
        {pub.url && (
          <a href={pub.url} target="_blank" rel="noreferrer" className="source-link">
            Open source
          </a>
        )}
      </div>
    </article>
  );
}

function TrialCard({ trial }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <article className="trial-card">
      <div className="trial-top">
        <div className="trial-badges">
          <span className="badge badge-gold">ClinicalTrials</span>
          <span className="badge badge-slate">{(trial.status || "Unknown").replace(/_/g, " ")}</span>
        </div>
        <span className="publication-year">{trial.nctId || "Pending"}</span>
      </div>

      <h3>{trial.title}</h3>

      <div className="trial-meta-grid">
        <TrialMeta label="Location" value={trial.locations || "Multiple sites"} />
        <TrialMeta label="Age range" value={trial.ageRange || "Not specified"} />
        <TrialMeta label="Sex" value={trial.sex || "All"} />
      </div>

      {expanded && (
        <div className="trial-detail-block">
          <div>
            <span className="detail-label">Eligibility criteria</span>
            <p>{trial.eligibilityCriteria}</p>
          </div>
          {trial.contact && (
            <div className="contact-card">
              <span className="detail-label">Central contact</span>
              {trial.contact.name && <p>{trial.contact.name}</p>}
              {trial.contact.email && <a href={`mailto:${trial.contact.email}`}>{trial.contact.email}</a>}
              {trial.contact.phone && <p>{trial.contact.phone}</p>}
            </div>
          )}
        </div>
      )}

      <div className="card-actions">
        <button type="button" className="text-button" onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Hide detail" : "Show detail"}
        </button>
        {trial.url && (
          <a href={trial.url} target="_blank" rel="noreferrer" className="source-link">
            View trial
          </a>
        )}
      </div>
    </article>
  );
}

function ChatMessage({ message }) {
  const isAi = message.role !== "user";
  const sections = isAi ? parseSummary(message.content) : [];

  return (
    <div className={`chat-row ${isAi ? "chat-row-ai" : "chat-row-user"}`}>
      <div className={`chat-avatar ${isAi ? "chat-avatar-ai" : "chat-avatar-user"}`}>{isAi ? "AI" : "You"}</div>
      <div className={`chat-bubble ${isAi ? "chat-bubble-ai" : "chat-bubble-user"}`}>
        {isAi && sections.length > 0 ? <SummarySections sections={sections.slice(0, 3)} compact /> : <p>{message.content}</p>}
      </div>
    </div>
  );
}

function EmptyState({ title, body, small = false }) {
  return (
    <div className={`empty-state ${small ? "small" : ""}`}>
      <h3>{title}</h3>
      <p>{body}</p>
    </div>
  );
}

function PreviewStat({ label, value }) {
  return (
    <div className="preview-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function FlowStep({ label, title }) {
  return (
    <div className="flow-step">
      <span>{label}</span>
      <strong>{title}</strong>
    </div>
  );
}

function TrialMeta({ label, value }) {
  return (
    <div className="trial-meta-item">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function LogoMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M16 3L6 8.5V15c0 6.6 4.1 12.5 10 14 5.9-1.5 10-7.4 10-14V8.5L16 3Z"
        fill="currentColor"
        opacity="0.18"
      />
      <path
        d="M16 4.5L7.5 9.2V15c0 5.7 3.5 10.8 8.5 12.4 5-1.6 8.5-6.7 8.5-12.4V9.2L16 4.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path d="M12.2 16.2L14.7 18.8L19.9 13.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LoadingSigil({ large = false, variant = "panel" }) {
  return (
    <span className={`loading-sigil ${large ? "large" : ""} ${variant}`} aria-hidden="true">
      <span className="loading-sigil-ring loading-sigil-ring-outer" />
      <span className="loading-sigil-ring loading-sigil-ring-mid" />
      <span className="loading-sigil-core">
        <LogoMark />
      </span>
    </span>
  );
}

export default App;
