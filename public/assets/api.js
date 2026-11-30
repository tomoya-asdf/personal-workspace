export class ApiError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
export function errorMessage(error) {
    return error instanceof Error ? error.message : '通信エラー';
}
async function responseJson(response) {
    const result = await response.json();
    if (!response.ok) {
        const message = typeof result === 'object' && result !== null && 'error' in result && typeof result.error === 'string'
            ? result.error : '通信エラー';
        throw new ApiError(response.status, message);
    }
    return result;
}
export async function api(path, method = 'GET', data) {
    const response = await fetch('/api' + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Workspace': '1' },
        ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    });
    return responseJson(response);
}
export async function upload(path, file) {
    const response = await fetch('/api' + path, {
        method: 'POST',
        headers: { 'X-Workspace': '1', 'Content-Type': 'application/octet-stream' },
        body: file,
    });
    return responseJson(response);
}
