import { mountPage } from "../pages/mount";
import { AdminApp } from "./AdminApp";
import type { AdminWindow } from "./context";

mountPage({ "admin-root": <AdminApp window={window as unknown as AdminWindow} /> });
