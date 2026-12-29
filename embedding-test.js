import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const model = "gemini-embedding-2";
const apiKey = process.env.GEMINI_API_KEY;
const documents = [
  {
    title: "Support Hours",
    text: "Our support team is available Monday to Friday, 9 AM to 6 PM."
  },
  {
    title: "Refund Policy",
    text: "Refund requests can be submitted within 7 days of purchase and are subject to review."
  },
  {
    title: "Pricing",
    text: "NovaDesk Basic plan costs $19 per month."
  }
];
const query = "task: search result | query: Can I get help on Saturday?";

if (!apiKey) {
  console.error("Embedding test failed: GEMINI_API_KEY is not set.");
  process.exitCode = 1;
} else {
  try {
    const genAI = new GoogleGenAI({ apiKey });
    const getEmbedding = async (text) => {
      const response = await genAI.models.embedContent({ model, contents: text });
      const vector = response.embeddings?.[0]?.values;
      if (!Array.isArray(vector) || vector.length === 0 || !vector.every(Number.isFinite)) {
        throw new Error("The API returned a missing, empty, or invalid embedding vector.");
      }
      return vector;
    };
    const cosineSimilarity = (left, right) => {
      if (left.length !== right.length) {
        throw new Error("Embedding vectors have different dimensions.");
      }

      let dotProduct = 0;
      let leftMagnitudeSquared = 0;
      let rightMagnitudeSquared = 0;
      for (let i = 0; i < left.length; i++) {
        dotProduct += left[i] * right[i];
        leftMagnitudeSquared += left[i] * left[i];
        rightMagnitudeSquared += right[i] * right[i];
      }

      const magnitudeProduct = Math.sqrt(leftMagnitudeSquared) * Math.sqrt(rightMagnitudeSquared);
      if (magnitudeProduct === 0) {
        throw new Error("Cosine similarity is undefined for a zero-magnitude vector.");
      }
      return dotProduct / magnitudeProduct;
    };

    const queryVector = await getEmbedding(query);
    const documentVectors = [];
    for (const document of documents) {
      const documentText = `title: ${document.title} | text: ${document.text}`;
      documentVectors.push(await getEmbedding(documentText));
    }

    if (documentVectors.some((vector) => vector.length !== queryVector.length)) {
      throw new Error("Query and document embedding dimensions do not match.");
    }

    const rankedDocuments = documents
      .map((document, index) => ({
        title: document.title,
        similarity: cosineSimilarity(queryVector, documentVectors[index])
      }))
      .sort((left, right) => right.similarity - left.similarity);

    console.log("Document cosine similarities:");
    for (const document of rankedDocuments) {
      console.log(`${document.title}: ${document.similarity.toFixed(6)}`);
    }
    console.log("Ranked highest to lowest:");
    rankedDocuments.forEach((document, index) => {
      console.log(`${index + 1}. ${document.title} (${document.similarity.toFixed(6)})`);
    });
  } catch {
    console.error("Embedding comparison failed: check Gemini API access, model availability, quota, and vector responses.");
    process.exitCode = 1;
  }
}
