export class AppError extends Error {
    constructor(message, status = 400, details = undefined) {
        super(message);
        this.status = status;
        this.details = details;
    }
}

export class NotFoundError extends AppError {
    constructor(message) {
        super(message, 404);
    }
}

/** The file changed since the client read it; `current` is what is on disk now. */
export class ConflictError extends AppError {
    constructor(message, current) {
        super(message, 409, current);
    }
}
