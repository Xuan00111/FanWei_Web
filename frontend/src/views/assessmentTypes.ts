import type { Progress, Project, TaskDetail, Task } from '../api'

export const groups = ['up', 'peer', 'down', 'self'] as const
export type Group = (typeof groups)[number]
export type Assignment = { rater_id:string; relation:Group }
export type Rules = {
  groups:Record<Group,{selected:number;required:number}>
  shortages:Partial<Record<Group,number>>
  other_needed:number
  min_other:number
}
export type Relationship = {
  subject_id:string; manager:string|null; review:string; rule:Rules
  exemption:{reason:string;state:'pending'|'approved'|'rejected'}|null
}
export type RelationshipDetail = Relationship & {
  assignments:Assignment[]
  candidates:Array<{id:string;name:string;department:string}>
}
export type AssessmentProject = Project & {purpose:string;automatic_relationships:boolean}
export type ProgressCounts = {assigned:number;submitted:number;in_progress:number}
export type AssessmentProgress = Progress & ProgressCounts & {groups:Record<Group,ProgressCounts>}
export type PersonalProgress = ProgressCounts & {
  project_id:string;project:string;end_at:string|null;review:string;groups:Record<Group,ProgressCounts>
}
export type WorkspaceAssignment = {project_id:string;project:string;subject_id:string;name:string;department:string;end_at:string|null;review:string}
export type SurveyWorkspace = {progress:PersonalProgress[];assignments:WorkspaceAssignment[]}
export type SurveyTask = Task & {end_at:string|null;started_at:string|null}
export type SurveyDetail = TaskDetail & SurveyTask & {writable:boolean;revision:number;allow_na:boolean}
export type ReminderResult = {queued:number;skipped:number}
