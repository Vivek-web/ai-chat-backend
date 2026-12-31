import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const model = "gemini-embedding-2";
const documents = [
  {
    documentName: "Support Hours",
    content: "NovaTech Solutions support hours are Monday to Friday, from 9 AM to 6 PM.",
    requiredRole: "customer"
  },
  {
    documentName: "Refund Policy",
    content: "NovaTech Solutions refund requests can be submitted within 7 days of purchase and are subject to review.",
    requiredRole: "customer"
  },
  {
    documentName: "Pricing",
    content: "NovaDesk Basic plan costs $19 per month.",
    requiredRole: "customer"
  },
  {
    documentName: "Internal Escalation Procedure",
    content: "Support agents must escalate unresolved billing disputes to the billing team.",
    requiredRole: "support_agent"
  }
];
let pool;

async function withPoolClient(callback) {
  const client = await pool.connect();
  try {
    return await callback(client);
  } finally {
    client.release();
  }
}

async function withDocumentLockTransaction(client, document, callback) {
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
      [document.documentName, document.content]
    );
    const result = await callback(client);
    await client.query("COMMIT");
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original ingestion error if rollback also fails.
      }
    }
    throw error;
  }
}

async function findExistingDocument(client, document) {
  const { rows } = await client.query(
    "SELECT id FROM document_chunks WHERE document_name = $1 AND content = $2 LIMIT 1",
    [document.documentName, document.content]
  );
  return rows.length > 0;
}

async function mergeRequiredRole(client, document) {
  await client.query(
    `UPDATE document_chunks
     SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('required_role', $3::text)
     WHERE document_name = $1 AND content = $2`,
    [document.documentName, document.content, document.requiredRole]
  );
}

try {
  ({ pool } = await import("./db.js"));

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }
  const genAI = new GoogleGenAI({ apiKey });

  for (const document of documents) {
    const alreadyExists = await withPoolClient((client) =>
      withDocumentLockTransaction(client, document, async (transactionClient) => {
        const exists = await findExistingDocument(transactionClient, document);
        if (exists) {
          await mergeRequiredRole(transactionClient, document);
        }
        return exists;
      })
    );
    if (alreadyExists) {
      console.log(`Updated role metadata for existing document: ${document.documentName}`);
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
      source: "NovaTech support documentation",
      required_role: document.requiredRole
    };
    const inserted = await withPoolClient((client) =>
      withDocumentLockTransaction(client, document, async (transactionClient) => {
        const exists = await findExistingDocument(transactionClient, document);
        if (exists) {
          await mergeRequiredRole(transactionClient, document);
          return null;
        }

        const { rows } = await transactionClient.query(
          `INSERT INTO document_chunks (document_name, content, embedding, metadata)
           VALUES ($1, $2, $3::vector, $4::jsonb)
           RETURNING id, document_name`,
          [document.documentName, document.content, JSON.stringify(embedding), JSON.stringify(metadata)]
        );
        if (!rows[0]) {
          throw new Error(`Insert returned no row for ${document.documentName}.`);
        }
        return rows[0];
      })
    );
    if (!inserted) {
      console.log(`Skipped duplicate document: ${document.documentName}`);
      continue;
    }
    console.log(`Inserted document: ${inserted.document_name} (id: ${inserted.id})`);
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
