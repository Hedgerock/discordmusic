export class BackendFailure extends Error {
    constructor(phase: string, options?: ErrorOptions) {
        super(`Music backend failed during ${phase}.`, options);
    }
}
