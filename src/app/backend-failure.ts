export class BackendFailure extends Error {
    constructor(
        readonly phase: string,
        options?: ErrorOptions,
    ) {
        super(`Music backend failed during ${phase}.`, options);
    }
}
