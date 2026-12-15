import { mountPage } from "../mount";
import { LandingFooter, LandingHeader, LandingMain } from "./Landing";

mountPage({ "site-header": <LandingHeader />, main: <LandingMain />, "site-footer": <LandingFooter /> });
