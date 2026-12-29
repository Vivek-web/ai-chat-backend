import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const model = "gemini-embedding-2";
const documents = [
  {
    documentName: "Support Hours",
    content: "NovaTech Solutions support hours are Monday to Friday, from 9 AM to 6 PM."
  },
  {
    documentName: "Refund Policy",
    content: "NovaTech Solutions refund requests can be submitted within 7 days of purchase and are subject to review."
  },
  {
    documentName: "Pricing",
    content: "NovaDesk Basic plan costs $19 per month."
  }
];
let pool;

try {
  ({ pool } = await import("./db.js"));

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }
  const genAI = new GoogleGenAI({ apiKey });

  for (const document of documents) {
    const existing = await pool.query(
      "SELECT id FROM document_chunks WHERE document_name = $1 AND content = $2 LIMIT 1",
      [document.documentName, document.content]
    );
    if (existing.rows.length > 0) {
      console.log(`Skipped existing document: ${document.documentName}`);
      continue;
    }

    const response = await genAI.models.embedContent({
      model,
      contents: `title: ${document.documentName} | text: ${document.content}`
    });
    const embedding = response.embeddings?.[0]?.values;
    if (!Array.isArray(embedding) || embedding.length !== 3072 || !embedding.every(Number.isFinite)) {
      throw new Error(`Gemini returned an invalid embedding for ${document.documentName}.`);
    }

    const metadata = {
      title: document.documentName,
      embeddingModel: model,
      source: "NovaTech support documentation"
    };
    const { rows } = await pool.query(
      `INSERT INTO document_chunks (document_name, content, embedding, metadata)
       VALUES ($1, $2, $3::vector, $4::jsonb)
       RETURNING id, document_name`,
      [document.documentName, document.content, JSON.stringify(embedding), JSON.stringify(metadata)]
    );
    if (!rows[0]) {
      throw new Error(`Insert returned no row for ${document.documentName}.`);
    }

    console.log(`Inserted document: ${rows[0].document_name} (id: ${rows[0].id})`);
  }
} catch {
  console.error("Support document ingestion failed. Check Gemini API access and PostgreSQL configuration.");
  process.exitCode = 1;
} finally {
  if (pool) {
    try {
      await pool.end();
    } catch {
      console.error("Could not close the PostgreSQL pool cleanly.");
      process.exitCode = 1;
    }
  }
}
