import { mountPage } from "../mount";
import { initialAuthMode, LoginPage } from "./LoginPage";

mountPage({ "main-content": <LoginPage initialMode={initialAuthMode(window.location.search)} /> });
