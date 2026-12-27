import { BUILD, CODE } from "../config.js";
import { tizenApis } from "../panel/apis.js";
import { call } from "../panel/result.js";
import { report } from "../server.js";
import { saved } from "../storage.js";
import { plain } from "./plain.js";

// Samsung's own players on the frame draw a picture without the navy
// launch screen our app gets at every start (E2 against E20b): what they
// declare, to copy (PLAN 2.6r). Read-only, once per code and package, on
// any start.
const PLAYERS = ["PbHvnmrROv.VXPlayer", "com.samsung.ep.epd-cms-client"];
export function probePlayers() {
  if (saved("players") === CODE + BUILD) return;
  saved("players", CODE + BUILD);
  const t = tizenApis;
  if (!t || !t.application) return report("probe", { part: "players", error: "no tizen.application" });
  const a = t.application;
  const own = call(function () { return a.getCurrentApplication().appInfo.id; });
  [own.ok ? own.value! : "FrmFrame01.Frame"].concat(PLAYERS).forEach(function (id) {
    const info = call(function () { return plain(a.getAppInfo(id)); });
    const meta = call(function () {
      return a.getAppMetaData(id).map(function (m) { return [m.key, m.value]; });
    });
    const pkg = call(function () {
      const p = t.package.getPackageInfo(info.ok && info.value ? info.value.packageId : id.split(".")[0]);
      return { id: p.id, name: p.name, version: p.version, type: p.type, appIds: p.appIds,
        preloaded: p.preloaded, removable: p.removable, totalSize: p.totalSize };
    });
    const cert = call(function () {
      return a.getAppCerts(id).map(function (c) { return c.type; });
    });
    report("probe", { part: "players", app: id, info: info, meta: meta, package: pkg, certs: cert });
  });
}
