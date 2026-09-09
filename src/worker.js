import { compare } from "./simulate.js";
self.onmessage = ({ data }) => {
    try {
        self.postMessage({
            id: data.id,
            result: compare(data.model, data.scenario),
        });
    }
    catch (error) {
        self.postMessage({
            id: data.id,
            error: error instanceof Error ? error.message : String(error),
        });
    }
};
