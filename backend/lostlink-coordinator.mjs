import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { timingSafeEqual } from "crypto";

const s3 = new S3Client({});
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TableName = process.env.TABLE_NAME;
const headers = { "Content-Type": "application/json" };
const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function keyOk(k) {
  const a = Buffer.from(String(k || ""));
  const b = Buffer.from(process.env.COORDINATOR_KEY || "");
  return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

async function scanAll() {
  const items = [];
  let key;
  do {
    const r = await db.send(new ScanCommand({ TableName, ExclusiveStartKey: key }));
    items.push(...(r.Items || []));
    key = r.LastEvaluatedKey;
  } while (key);
  return items;
}

async function list() {
  const all = await scanAll();
  const byId = new Map(all.map((x) => [x.itemId, x]));
  const reqs = all.filter((x) => x.kind === "request").sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")).slice(0, 60);
  const out = [];
  for (const r of reqs) {
    const it = byId.get(r.targetItemId) || {};
    let photoUrl = null;
    if (it.photoKey) {
      photoUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.BUCKET_NAME, Key: it.photoKey }), { expiresIn: 1800 });
    }
    out.push({
      requestId: r.itemId, shortId: r.itemId.slice(0, 12).toUpperCase(), status: r.status,
      claim: r.claim, claimerContact: r.claimerContact, note: r.note || "",
      createdAt: r.createdAt, decidedAt: r.decidedAt || null, decisionNote: r.decisionNote || "",
      item: {
        itemId: it.itemId, description: it.description, place: it.place || "", contact: it.contact || "",
        hiddenDetail: it.hiddenDetail || "", aiType: it.aiType || "", aiColour: it.aiColour || "", aiBrand: it.aiBrand || "",
        claimedAt: it.claimedAt || null, handedOverAt: it.handedOverAt || null, photoUrl,
      },
    });
  }
  return reply(200, { requests: out });
}

async function decide({ requestId, decision, note }) {
  if (!["approve", "reject"].includes(decision)) return reply(400, { message: "Choose approve or reject." });
  const msg = String(note || "").trim().slice(0, 300);
  const { Item: r } = await db.send(new GetCommand({ TableName, Key: { itemId: String(requestId || "") } }));
  if (!r || r.kind !== "request") return reply(404, { message: "Request not found." });
  if (r.status !== "pending") return reply(409, { message: "This request was already decided." });

  const now = new Date().toISOString();
  await db.send(new UpdateCommand({
    TableName, Key: { itemId: r.itemId },
    UpdateExpression: "SET #s = :s, decidedAt = :t, decisionNote = :n",
    ExpressionAttributeNames: { "#s": "status" },
    ExpressionAttributeValues: { ":s": decision === "approve" ? "approved" : "rejected", ":t": now, ":n": msg },
  }));
  if (decision === "approve") {
    await db.send(new UpdateCommand({
      TableName, Key: { itemId: r.targetItemId },
      UpdateExpression: "SET claimedAt = if_not_exists(claimedAt, :t), claimedVia = :v",
      ExpressionAttributeValues: { ":t": now, ":v": "coordinator" },
    }));
  }
  return reply(200, { ok: true });
}

export const handler = async (event) => {
  try {
    const body = JSON.parse(event.body || "{}");
    if (!keyOk(body.key)) {
      await sleep(800);
      return reply(401, { message: "That passcode is not correct." });
    }
    if (body.action === "list") return await list();
    if (body.action === "decide") return await decide(body);
    return reply(400, { message: "Unknown action." });
  } catch (e) {
    console.error(e);
    return reply(500, { message: "Something went wrong. Try again." });
  }
};
