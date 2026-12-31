import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import { getAllowedDocumentRoles, parseRoleArgument } from "./document-access.js";

dotenv.config();

const model = "gemini-embedding-2";
const { userRole, remainingArgs } = parseRoleArgument(process.argv.slice(2));
const allowedDocumentRoles = getAllowedDocumentRoles(userRole);
const query = remainingArgs.join(" ").trim() || "What are your support hours?";
const embeddingInput = `task: search result | query: ${query}`;
let pool;

try {
  ({ pool } = await import("./db.js"));

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const genAI = new GoogleGenAI({ apiKey });
  const response = await genAI.models.embedContent({
    model,
    contents: embeddingInput
  });
  const embedding = response.embeddings?.[0]?.values;
  if (!Array.isArray(embedding) || embedding.length !== 3072 || !embedding.every(Number.isFinite)) {
    throw new Error("Gemini did not return a valid 3072-dimensional embedding.");
  }

  const { rows } = await pool.query(
    `SELECT id, document_name, content, embedding <=> $1::vector AS cosine_distance
     FROM document_chunks
     WHERE metadata->>'required_role' = ANY($2::text[])
     ORDER BY embedding <=> $1::vector ASC
     LIMIT 3`,
    [JSON.stringify(embedding), allowedDocumentRoles]
  );

  console.log(`Query: ${query}`);
  console.log(`User role: ${userRole}`);
  if (rows.length === 0) {
    console.log("No matching document chunks found.");
  } else {
    for (const [index, row] of rows.entries()) {
      console.log(`\nResult ${index + 1}`);
      console.log(`ID: ${row.id}`);
      console.log(`Document: ${row.document_name}`);
      console.log(`Content: ${row.content}`);
      console.log(`Cosine distance: ${row.cosine_distance}`);
    }
  }
} catch {
  console.error("Semantic search failed. Check Gemini API access and PostgreSQL configuration.");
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
