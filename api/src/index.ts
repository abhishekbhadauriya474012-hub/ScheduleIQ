import "dotenv/config";
import { createServer } from "./app";

const port = Number(process.env.PORT || 4000);
createServer().listen(port, () => process.stdout.write(`api listening on :${port}\n`));
