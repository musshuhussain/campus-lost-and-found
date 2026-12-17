# Backend (AWS Lambda, Node.js, ESM)

Each file is the `index.mjs` of one Lambda function with a Function URL, in ap-southeast-2.

| Function | File | Purpose |
|---|---|---|
| lostlink-saveItem | lostlink-saveItem.mjs | Stores a report, uploads the photo to S3, tags it with Bedrock (Nova Lite) |
| lostlink-listItems | lostlink-listItems.mjs | Lists found items, hides private fields, adds presigned photo URLs |
| lostlink-claimItem | lostlink-claimItem.mjs | Judges a claim with Bedrock and reveals the finder's contact on success |
| lostlink-track | lostlink-track.mjs | Report status, handover, coordinator requests |
| lostlink-coordinator | lostlink-coordinator.mjs | Passcode-protected desk for coordinators |

Environment variables: `TABLE_NAME`, `BUCKET_NAME`, `BEDROCK_MODEL_ID` (optional), `COORDINATOR_KEY` (coordinator only, never committed).
