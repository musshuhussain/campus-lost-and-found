import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { randomUUID } from "crypto";

const s3 = new S3Client({});
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const bedrock = new BedrockRuntimeClient({});
const headers = { "Content-Type": "application/json" };

const PROMPT =
  'This is a photo of an item for a campus lost and found. Reply with only JSON like ' +
  '{"type":"","colour":"","brand":"","features":""}. ' +
  'type and colour are single lowercase words. brand is "unknown" if not visible. ' +
  'features is a short phrase. Never include names, ID numbers or phone numbers.';

async function describePhoto(bytes) {
  try {
    const resp = await bedrock.send(new ConverseCommand({
      modelId: process.env.BEDROCK_MODEL_ID || "amazon.nova-lite-v1:0",
      messages: [{ role: "user", content: [
        { image: { format: "jpeg", source: { bytes } } },
        { text: PROMPT },
      ]}],
      inferenceConfig: { maxTokens: 300, temperature: 0 },
    }));
    const text = resp.output.message.content[0].text;
    const match = text.match(/\{[\s\S]*\}/);
    const j = JSON.parse(match[0]);
    return {
      aiType: String(j.type || "").toLowerCase(),
      aiColour: String(j.colour || "").toLowerCase(),
      aiBrand: String(j.brand || "").toLowerCase(),
      aiFeatures: String(j.features || "").toLowerCase(),
    };
  } catch (e) {
    console.error("Bedrock failed", e);
    return {};
  }
}

export const handler = async (event) => {
  try {
    const body = JSON.parse(event.body || "{}");
    const { kind, description, place, photoBase64, contentType, contact, hiddenDetail } = body;
    if (!["lost", "found"].includes(kind) || !description) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: "kind and description are required" }) };
    }
    const itemId = randomUUID();
    let photoKey = null;
    let ai = {};
    if (photoBase64) {
      const bytes = Buffer.from(photoBase64, "base64");
      photoKey = `photos/${itemId}.jpg`;
      await s3.send(new PutObjectCommand({
        Bucket: process.env.BUCKET_NAME,
        Key: photoKey,
        Body: bytes,
        ContentType: contentType || "image/jpeg",
      }));
      ai = await describePhoto(bytes);
    }
    const item = { itemId, kind, description, place: place || "", photoKey, contact: contact || "", hiddenDetail: hiddenDetail || "", ...ai, createdAt: new Date().toISOString() };
    await db.send(new PutCommand({ TableName: process.env.TABLE_NAME, Item: item }));
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, itemId, ai }) };
  } catch (e) {
    console.error(e);
    return { statusCode: 500, headers, body: JSON.stringify({ error: "Server error" }) };
  }
};
