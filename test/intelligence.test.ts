import { describe, expect, test } from "bun:test"
import { assess, rankAlternatives, safeRange } from "../src/core/intelligence"
import type { InstalledEntry } from "../src/types"
const now = Date.parse("2026-12-04T00:00:00Z")
const entry = (overrides: Partial<InstalledEntry> = {}): InstalledEntry => ({ key:"a", file:"a",scope:"",spec:"opencode-quota@1.0.0",kind:"npm",name:"opencode-quota",pin:"exact",configured:"1.0.0",hasOptions:false,id:"quota",status:"active",runtimeVersion:"1.0.0",installedVersion:"1.0.0",restartReason:"",autoUpdate:"off",error:"",rule:"",features:["tui"],outdated:false,latest:"",self:false,...overrides })
const subject = { name:"opencode-quota",version:"1.0.0",description:"token quota and usage",manifest:{peerDependencies:{"@opencode/plugin":"^2.4.0"},exports:{"./tui":"./tui.js"}},published:"2026-06-01T00:00:00Z" }

describe("evidence based intelligence", () => {
  test("distinguishes declared requirements from a loaded runtime", () => {
    const rows=assess(subject,"2.4.4",[entry()],{},now)
    expect(rows.find(x=>x.section==="Declared compatibility")?.status).toContain("include")
    const contradictory = {...subject, manifest: {engines:{opencode:">=2.0.0"},peerDependencies:{"@opencode/plugin": ">=3.0.0"}}}
    expect(assess(contradictory,"2.4.4",[],{},now).find(x=>x.section==="Declared compatibility")?.status).toContain("excludes")
    expect(rows.find(x=>x.section==="Observed runtime")?.status).toBe("Loaded")
    expect(rows.find(x=>x.section==="Terminal")?.status).toBe("Terminal entry declared")
    expect(rows.find(x=>x.section==="Desktop")?.status).toBe("Unknown")
    expect(assess(subject,"2.4.4",[entry({runtimeVersion:"2.0.0"})],{},now).find(x=>x.section==="Observed runtime")?.status).toBe("Different version observed")
  })
  test("refuses unsupported range syntax instead of inventing a verdict", () => {
    expect(safeRange("2.4.4","^2.4.0")).toBe(true)
    expect(safeRange("2.4.4",">=3.0.0")).toBe(false)
    expect(safeRange("2.4.4",">=3")).toBe(false)
    for (const range of ["nonsense", "<=2", ">=2.0.0-beta.1", "1.0.0 - 2.0.0", "workspace:*", ">=x", "1.x.4"]) expect(safeRange("2.4.4",range)).toBeUndefined()
  })
  test("reports duplicate IDs and overlap only as potential conflicts", () => {
    const other=entry({key:"b",name:"another-quota",spec:"another-quota",id:"quota"})
    const rows=assess(subject,"2.4.4",[entry(),other],{b:"token usage"},now)
    expect(rows.some(x=>x.status==="Duplicate plugin identifier")).toBe(true)
    expect(rows.find(x=>x.section==="Potential overlap")?.evidence).toContain("does not establish a conflict")
  })
  test("does not mistake an ordinary load error or age for confirmed incompatibility or abandonment", () => {
    const failed=entry({status:"failed",error:"network unavailable"})
    const rows=assess({...subject,published:"2020-01-01"},"2.4.4",[failed],{},now)
    expect(rows.find(x=>x.section==="Observed runtime")?.status).toBe("Load failed; cause unclassified")
    const incompatible = entry({status:"failed",error:"OpenCode plugin API is incompatible with this version"})
    expect(assess(subject,"2.4.4",[incompatible],{},now).find(x=>x.section==="Observed runtime")?.status).toBe("Reported runtime incompatibility")
    expect(rows.find(x=>x.section==="Maintenance")?.status).toBe("Potentially inactive")
    expect(assess({...subject,archived:true},"2.4.4",[],{},now).find(x=>x.section==="Maintenance")?.status).toBe("Archived")
  })
  test("ranks similar, declared compatible, recent candidates and filters archived candidates", () => {
    const candidates=[{name:"old-quota",description:"token quota",published:"2020-01-01"},{name:"new-quota",description:"token quota usage",manifest:subject.manifest,published:"2026-11-01"},{name:"archived-quota",description:"token quota",archived:true},{name:"git-tools",description:"git branch"}]
    const ranked=rankAlternatives(subject,candidates,"2.4.4",now)
    expect(ranked.map(x=>x.name)).toEqual(["new-quota","old-quota"])
    expect(ranked[0]!.evidence.join(" ")).toContain("description categories")
    expect(ranked[0]!.evidence.join(" ")).toContain("feature-description terms")
  })
})
