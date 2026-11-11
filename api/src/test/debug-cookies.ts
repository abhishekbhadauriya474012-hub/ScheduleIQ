import "dotenv/config";
import request from "supertest";
import { createServer } from "../app";
import { pool } from "../db/pool";

const app = createServer();
const email = `dbg-${Date.now()}@test.dev`;
const r1 = await request(app).post("/api/auth/register").send({ email, password: "correct horse battery" });
console.log("register:", r1.status);
const r2 = await request(app).post("/api/auth/login").send({ email, password: "correct horse battery" });
console.log("login:", r2.status, JSON.stringify(r2.headers["set-cookie"]));
await pool.end();
