const path = require("path");
const xml2js = require("xml2js");
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const axios = require("axios");
const Groq = require("groq-sdk");

require("dotenv").config({ path: path.join(__dirname, ".env") });

const app = express();
app.use(cors());
app.use(express.json());

let userContext = {
  lastDisease: "",
  lastQuery: "",
  history: [],
  patientInfo: null
};

if (process.env.MONGO_URI) {
  mongoose
    .connect(process.env.MONGO_URI)
    .then(() => console.log("MongoDB connected"))
    .catch((err) => console.log("DB skipped:", err.message));
} else {
  console.log("MongoDB skipped: no MONGO_URI configured");
}

const QueryLog =
  mongoose.models.QueryLog
  || mongoose.model(
    "QueryLog",
    new mongoose.Schema({
      query: String,
      disease: String,
      timestamp: { type: Date, default: Date.now }
    })
  );

const groq = process.env.GROQ_API_KEY ? new Groq({ apiKey: process.env.GROQ_API_KEY }) : null;

const FOLLOWUP_SIGNALS = [
  "can i",
  "should i",
  "is it safe",
  "diet",
  "vitamin",
  "this",
  "that",
  "it",
  "they",
  "these",
  "how about",
  "what about",
  "also",
  "additionally",
  "and"
];

function isFollowUp(query = "") {
  const lower = query.toLowerCase();
  return FOLLOWUP_SIGNALS.some((word) => lower.includes(word));
}

function normalizeWhitespace(value = "") {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeForMatch(value = "") {
  return normalizeWhitespace(value)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatAbstract(abstractRaw) {
  if (typeof abstractRaw === "string") return abstractRaw;
  if (abstractRaw?._) return abstractRaw._;
  if (Array.isArray(abstractRaw)) {
    return abstractRaw.map((chunk) => chunk._ || chunk).join(" ");
  }
  return "No abstract available";
}

function buildSupportingSnippet(text = "") {
  if (!text || text === "No abstract available") {
    return "No supporting snippet available.";
  }

  return text.slice(0, 220).trim() + (text.length > 220 ? "..." : "");
}

function buildSourceAttribution(publications = []) {
  return publications.slice(0, 4).map((publication) => ({
    title: publication.title,
    authors: publication.authors || "Unknown authors",
    year: publication.year || "Unknown year",
    platform: publication.source,
    url: publication.url,
    supportingSnippet: publication.supportingSnippet || buildSupportingSnippet(publication.abstract)
  }));
}

function inferDiseaseFromQuery(query = "") {
  const normalized = query.trim().replace(/\s+/g, " ");
  if (!normalized) return "";

  const patterns = [
    /(?:for|of|on|about)\s+([a-zA-Z0-9'’\-\s]+?)(?:\s+(?:in|near|with|using|treatment|therapy|research|clinical|trial|trials|study|studies)\b|$)/i,
    /([a-zA-Z0-9'’\-\s]+?)\s+(?:treatment|therapy|research|clinical trials|trial|studies|study)\b/i
  ];

  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (match?.[1]) {
      const candidate = match[1]
        .replace(/^(latest|recent|top|best)\s+/i, "")
        .replace(/\b(the|a|an)\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim();

      if (candidate && candidate.split(" ").length <= 6) {
        return candidate;
      }
    }
  }

  return "";
}

function buildDiseaseTerms(...values) {
  const terms = values
    .flatMap((value) => normalizeForMatch(value).split(" "))
    .filter((term) => term.length >= 3);

  return [...new Set(terms)];
}

function countTermMatches(text = "", terms = []) {
  const normalized = normalizeForMatch(text);

  return terms.reduce((total, term) => {
    if (!term) return total;
    return total + (normalized.includes(term) ? 1 : 0);
  }, 0);
}

function looksRelevantToDisease(publication, diseaseTerms) {
  if (!diseaseTerms.length) return true;

  const titleMatches = countTermMatches(publication.title, diseaseTerms);
  const abstractMatches = countTermMatches(publication.abstract, diseaseTerms);
  return titleMatches > 0 || abstractMatches >= Math.min(2, diseaseTerms.length);
}

function scorePublication(publication, diseaseTerms) {
  const year = parseInt(publication.year, 10);
  const titleMatches = countTermMatches(publication.title, diseaseTerms);
  const abstractMatches = countTermMatches(publication.abstract, diseaseTerms);
  const recencyBonus = Number.isFinite(year) ? Math.max(0, year - 2018) * 25 : 0;
  const abstractBonus =
    publication.abstract && publication.abstract !== "No abstract available"
      ? Math.min(publication.abstract.length, 1400) / 8
      : 0;
  const sourceBonus = publication.source === "PubMed" ? 300 : 150;

  return sourceBonus + recencyBonus + abstractBonus + titleMatches * 600 + abstractMatches * 120;
}

function dedupePublications(publications = []) {
  const seen = new Set();

  return publications.filter((publication) => {
    const key = normalizeForMatch(publication.url || publication.title);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function formatPublicationLine(publication) {
  const title = publication.title || "Untitled study";
  const authors = publication.authors || "Unknown authors";
  const year = publication.year || "Unknown year";
  const platform = publication.platform || publication.source || "Unknown source";
  const url = publication.url || "No URL available";
  const snippet = publication.supportingSnippet || buildSupportingSnippet(publication.abstract);

  return `- ${title} | ${authors} | ${year} | ${platform} | ${url} | ${snippet}`;
}

function buildDeterministicSummary({ query, disease, patientSummary, publications, clinicalTrials, sourceAttribution }) {
  const conditionLabel = disease || query || "the submitted query";
  const overviewLines = [
    `${conditionLabel} was used as the primary focus for this evidence search.`,
    patientSummary
      ? `The summary is personalized using the active patient profile: ${patientSummary}.`
      : "No patient profile was provided, so this summary reflects the query alone."
  ];

  const insightLines = publications.length
    ? publications.slice(0, 4).map((publication) => {
        const journalPart = publication.journal ? ` in ${publication.journal}` : "";
        return `- ${publication.title} (${publication.year || "year unavailable"})${journalPart}. ${publication.supportingSnippet}`;
      })
    : ["- No matching publications were retrieved from PubMed or OpenAlex for this query."];

  const trialLines = clinicalTrials.length
    ? clinicalTrials.slice(0, 3).map((trial) => {
        const phasePart = trial.phase ? ` | ${trial.phase}` : "";
        return `- ${trial.title} | ${trial.status}${phasePart} | ${trial.locations}`;
      })
    : ["- No matching clinical trials were retrieved for this query."];

  const sourceLines = sourceAttribution.length
    ? sourceAttribution.map(formatPublicationLine)
    : ["- No source attribution is available because no evidence was retrieved."];

  return `## Condition Overview
${overviewLines.join(" ")}

## Key Research Insights
${insightLines.join("\n")}

## Treatment Considerations
Use the retrieved literature and trials as a discussion starter with a licensed clinician. Prioritize disease-specific studies, recent evidence, and eligibility criteria that fit the patient profile before acting on any finding.

## Relevant Clinical Trials
${trialLines.join("\n")}

## Source Attribution
${sourceLines.join("\n")}

## Important Disclaimer
This is for informational purposes only. Consult a licensed physician before making any medical decisions.`;
}

app.get("/", (req, res) => res.send("Curalink API"));
app.get("/api/health", (req, res) => res.json({ ok: true }));

app.post("/api/query", async (req, res) => {
  try {
    const { query, patient } = req.body || {};

    if (!query?.trim()) {
      return res.status(400).json({ error: "Query is required." });
    }

    if (patient?.name) {
      userContext.patientInfo = patient;
    }

    const activePatient = userContext.patientInfo || patient || null;

    let patientContext = "";
    if (activePatient?.name) {
      patientContext = `
Patient Profile:
  Name: ${activePatient.name}
  Age: ${activePatient.age || "unknown"}
  Condition: ${activePatient.disease || "not specified"}
  Location: ${activePatient.location || "not specified"}
`;
    }

    let disease = "";
    let additional = "";

    const diseaseMatch = query.match(/Disease of Interest:\s*([^\n-]*)/i);
    if (diseaseMatch) disease = diseaseMatch[1].trim();

    const additionalMatch = query.match(/Additional Query:\s*([^\n-]*)/i);
    if (additionalMatch) additional = additionalMatch[1].trim();

    if (!disease && activePatient?.disease) {
      disease = activePatient.disease;
    }

    if (!disease) {
      disease = inferDiseaseFromQuery(query);
    }

    if (!disease) {
      if (userContext.lastDisease && isFollowUp(query)) {
        disease = userContext.lastDisease;
        console.log("Using previous context:", disease);
      } else if (!isFollowUp(query)) {
        console.log("New topic detected. Clearing context.");
        userContext.lastDisease = "";
        userContext.history = [];
      }
    }

    if (disease) {
      userContext.lastDisease = disease;
    }

    userContext.lastQuery = query;
    userContext.history.push({ role: "user", content: query });

    let cleanQuery = "";
    if (disease && additional) {
      cleanQuery = `${additional} ${disease}`;
    } else if (isFollowUp(query) && userContext.lastDisease) {
      cleanQuery = `${query} ${userContext.lastDisease}`;
    } else if (disease) {
      cleanQuery = disease;
    } else {
      cleanQuery = query;
    }

    const diseaseTerms = buildDiseaseTerms(disease, cleanQuery, activePatient?.disease);
    const expandedQuery = disease
      ? `"${disease}" AND (treatment OR therapy OR research OR clinical trial)`
      : `${cleanQuery} research clinical`;
    console.log("Expanded query:", expandedQuery);

    let pubmedResults = [];
    try {
      const searchRes = await axios.get(
        "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi",
        {
          params: {
            db: "pubmed",
            term: expandedQuery,
            retmax: 100,
            sort: "pub date",
            retmode: "json"
          }
        }
      );

      const ids = searchRes.data.esearchresult?.idlist || [];
      const topIds = ids.slice(0, 30);

      if (topIds.length > 0) {
        const fetchRes = await axios.get(
          "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi",
          {
            params: {
              db: "pubmed",
              id: topIds.join(","),
              retmode: "xml"
            }
          }
        );

        const parser = new xml2js.Parser({ explicitArray: false });
        const parsed = await parser.parseStringPromise(fetchRes.data);
        const articles = parsed?.PubmedArticleSet?.PubmedArticle || [];
        const list = Array.isArray(articles) ? articles : [articles];

        pubmedResults = list
          .map((article) => {
            const medline = article.MedlineCitation;
            const detail = medline?.Article || {};
            const journal = detail.Journal || {};
            const pubDate = journal.JournalIssue?.PubDate || {};
            const year = pubDate.Year || pubDate.MedlineDate?.slice(0, 4) || "";
            const authorList = detail.AuthorList?.Author || [];

            const authors = Array.isArray(authorList)
              ? authorList
                  .slice(0, 3)
                  .map((author) => `${author.ForeName || ""} ${author.LastName || ""}`.trim())
                  .filter(Boolean)
                  .join(", ")
              : typeof authorList === "object"
                ? `${authorList.ForeName || ""} ${authorList.LastName || ""}`.trim()
                : "";

            const abstract = formatAbstract(detail.Abstract?.AbstractText);
            const pmid = medline?.PMID?._ || medline?.PMID || "";

            return {
              title:
                typeof detail.ArticleTitle === "object"
                  ? detail.ArticleTitle._
                  : detail.ArticleTitle || "Untitled",
              abstract,
              supportingSnippet: buildSupportingSnippet(abstract),
              authors,
              year,
              journal: journal.Title || "",
              url: pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}` : "",
              pmid,
              source: "PubMed"
            };
          })
          .filter((publication) => looksRelevantToDisease(publication, diseaseTerms))
          .map((publication) => ({
            ...publication,
            _score: scorePublication(publication, diseaseTerms)
          }));
      }
    } catch (error) {
      console.log("PubMed error:", error.message || error.code || "Unknown PubMed error");
    }

    let openAlexResults = [];
    try {
      const openRes = await axios.get("https://api.openalex.org/works", {
        params: {
          search: cleanQuery,
          "per-page": 50,
          page: 1,
          sort: "relevance_score:desc",
          filter: "from_publication_date:2018-01-01"
        }
      });

      openAlexResults = (openRes.data.results || [])
        .map((item) => {
          let abstract = "No abstract available";
          if (item.abstract_inverted_index) {
            const wordMap = {};
            Object.entries(item.abstract_inverted_index).forEach(([word, positions]) => {
              positions.forEach((position) => {
                wordMap[position] = word;
              });
            });

            abstract = Object.keys(wordMap)
              .sort((a, b) => Number(a) - Number(b))
              .map((position) => wordMap[position])
              .join(" ");
          }

          const authors = (item.authorships || [])
            .slice(0, 3)
            .map((author) => author.author?.display_name || "")
            .filter(Boolean)
            .join(", ");

          const year = item.publication_year?.toString() || "";
          const url =
            item.open_access?.oa_url
            || (item.doi ? `https://doi.org/${item.doi.replace(/^https?:\/\/doi\.org\//, "")}` : "")
            || item.id?.replace("https://openalex.org/", "https://openalex.org/works/")
            || "";

          return {
            title: item.title || "No title",
            abstract,
            supportingSnippet: buildSupportingSnippet(abstract),
            authors,
            year,
            journal: item.primary_location?.source?.display_name || "",
            url,
            source: "OpenAlex"
          };
        })
        .filter((publication) => looksRelevantToDisease(publication, diseaseTerms))
        .map((publication) => ({
          ...publication,
          _score: scorePublication(publication, diseaseTerms)
        }));
    } catch (error) {
      console.log("OpenAlex error:", error.message || error.code || "Unknown OpenAlex error");
    }

    const allPublications = dedupePublications([...pubmedResults, ...openAlexResults]);
    allPublications.sort((a, b) => {
      if (a.source === "PubMed" && b.source !== "PubMed") return -1;
      if (a.source !== "PubMed" && b.source === "PubMed") return 1;
      return (b._score || 0) - (a._score || 0);
    });

    const topPublications = allPublications.slice(0, 8).map(({ _score, ...rest }) => rest);
    const sourceAttribution = buildSourceAttribution(topPublications);

    let clinicalTrials = [];
    try {
      const trialsQuery = (disease || cleanQuery)
        .replace(/['"]/g, "")
        .replace(/[^a-zA-Z0-9\s]/g, "")
        .trim();

      const trialsRes = await axios.get("https://clinicaltrials.gov/api/v2/studies", {
        params: {
          "query.cond": trialsQuery,
          "filter.overallStatus": "RECRUITING,ACTIVE_NOT_RECRUITING,ENROLLING_BY_INVITATION,COMPLETED",
          pageSize: 50,
          format: "json"
        }
      });

      clinicalTrials = (trialsRes.data?.studies || [])
        .map((study) => {
          const protocol = study.protocolSection || {};
          const identification = protocol.identificationModule || {};
          const status = protocol.statusModule || {};
          const design = protocol.designModule || {};
          const eligibility = protocol.eligibilityModule || {};
          const contacts = protocol.contactsLocationsModule || {};

          const locations = (contacts.locations || [])
            .slice(0, 3)
            .map((location) => [location.city, location.state, location.country].filter(Boolean).join(", "))
            .filter(Boolean);

          const centralContact = contacts.centralContacts?.[0];

          return {
            nctId: identification.nctId || "",
            title: identification.briefTitle || "No title",
            status: status.overallStatus || "Unknown",
            phase:
              design.phases?.join(", ")
              || status.phase
              || status.phaseList?.phases?.join(", ")
              || "",
            eligibilityCriteria: eligibility.eligibilityCriteria
              ? `${eligibility.eligibilityCriteria.slice(0, 400)}...`
              : "See full listing",
            ageRange: `${eligibility.minimumAge || "N/A"} - ${eligibility.maximumAge || "N/A"}`,
            sex: eligibility.sex || "All",
            locations: locations.join(" | ") || "Multiple sites",
            contact: centralContact
              ? {
                  name: centralContact.name || "",
                  email: centralContact.email || "",
                  phone: centralContact.phone || ""
                }
              : null,
            supportingSnippet: eligibility.eligibilityCriteria
              ? `${eligibility.eligibilityCriteria.slice(0, 180)}...`
              : `${status.overallStatus || "Unknown"} trial with ${locations.length || "multiple"} site references.`,
            url: identification.nctId ? `https://clinicaltrials.gov/study/${identification.nctId}` : "",
            source: "ClinicalTrials"
          };
        })
        .filter((trial) => trial.title !== "No title")
        .slice(0, 6);
    } catch (error) {
      console.log("Trials error:", error.message || error.code || "Unknown ClinicalTrials error");
    }

    const patientSummary = activePatient?.name
      ? `${activePatient.name}, age ${activePatient.age || "unknown"}, condition ${activePatient.disease || "not specified"}, location ${activePatient.location || "not specified"}`
      : "";

    let summary = buildDeterministicSummary({
      query,
      disease,
      patientSummary,
      publications: topPublications,
      clinicalTrials,
      sourceAttribution
    });

    try {
      const hasEvidence = topPublications.length > 0 || clinicalTrials.length > 0;
      if (!hasEvidence) {
        throw new Error("No evidence retrieved for AI summarization.");
      }

      const pubSnippets = topPublications
        .slice(0, 4)
        .map(
          (publication, index) =>
            `[${index + 1}] "${publication.title}" (${publication.year || "Unknown year"}) | ${publication.authors || "Unknown authors"} | ${publication.source} | ${publication.url || "No URL"} | ${publication.supportingSnippet}`
        )
        .join("\n");

      const trialSnippets = clinicalTrials
        .slice(0, 3)
        .map((trial) => `- ${trial.title} | ${trial.status} | ${trial.phase || "Phase not listed"} | ${trial.locations}`)
        .join("\n");

      const attributionSnippets = sourceAttribution.map(formatPublicationLine).join("\n");

      const historyContext =
        userContext.history.length > 2
          ? userContext.history
              .slice(-4)
              .map((item) => `${item.role}: ${item.content}`)
              .join("\n")
          : "";

      const reasoningPrompt = `
You are a medical research assistant. Provide structured, personalized, non-hallucinated answers.

${patientContext}
${historyContext ? `\nConversation History:\n${historyContext}` : ""}

User Query: ${query}

Retrieved Publications:
${pubSnippets}

Active Clinical Trials:
${trialSnippets}

Source Attribution Candidates:
${attributionSnippets}

IMPORTANT:
- Personalize based on patient profile
- Reference only the retrieved studies and trials
- Do not invent data, outcomes, biomarkers, or trial details
- If evidence is thin, say so plainly
- Use only the retrieved sources below
- The source attribution section must include title, authors, year, platform, url, and a short supporting snippet

Respond EXACTLY in this format:
## Condition Overview
[2-3 sentences]

## Key Research Insights
[3-4 bullet points grounded in retrieved studies]

## Treatment Considerations
[2-3 sentences personalized to patient]

## Relevant Clinical Trials
[1-3 bullet points grounded in retrieved trials]

## Source Attribution
[2-4 bullet points with: title | authors | year | platform | url | supporting snippet]

## Important Disclaimer
This is for informational purposes only. Consult a licensed physician before making any medical decisions.
`;

      const ollamaUrl =
        process.env.OLLAMA_URL && process.env.OLLAMA_URL !== "disabled"
          ? process.env.OLLAMA_URL
          : "";

      if (ollamaUrl) {
        const ollamaRes = await axios.post(ollamaUrl, {
          model: process.env.OLLAMA_MODEL || "phi3",
          prompt: reasoningPrompt,
          stream: false
        });

        summary = ollamaRes.data.response || summary;
      } else if (groq) {
        const groqRes = await groq.chat.completions.create({
          model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
          messages: [{ role: "user", content: reasoningPrompt }],
          temperature: 0.2
        });

        summary = groqRes.choices?.[0]?.message?.content || summary;
      }
    } catch (error) {
      console.log("Summary generation error:", error.message || error.code || "Unknown summary error");
    }

    userContext.history.push({ role: "assistant", content: summary.slice(0, 300) });

    try {
      await QueryLog.create({ query, disease });
    } catch (error) {
      // Logging is optional.
    }

    return res.json({
      query,
      expandedQuery,
      summary,
      publications: topPublications,
      clinicalTrials,
      sourceAttribution,
      context: {
        disease: userContext.lastDisease,
        historyLength: userContext.history.length
      }
    });
  } catch (error) {
    console.error("FINAL ERROR:", error.message);
    return res.status(500).json({ error: "Internal server error", detail: error.message });
  }
});

app.post("/api/reset", (req, res) => {
  userContext = {
    lastDisease: "",
    lastQuery: "",
    history: [],
    patientInfo: null
  };

  res.json({ message: "Context cleared" });
});

if (require.main === module) {
  app.listen(5000, () => console.log("Curalink server running on port 5000"));
}

module.exports = app;
