// The signed-in workspace's backend and user, for screens that need them (the Team screen).
let rt = { backend: null, ws: null };
export const setRuntime = r => { rt = r; };
export const getRuntime = () => rt;
