import { runArtifactWorker } from "./artifacts/artifactWorker.ts";

await runArtifactWorker(process.argv[2]!);
