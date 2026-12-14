export type Sheet = {name:string;rows:(string|number)[][]}
export function readSheets(file: File):Promise<Sheet[]>
