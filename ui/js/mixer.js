// Runs next to the page, where sound is made. Two players come in, and two come out again. Everything passes
// through unchanged, except when one song should follow another without a gap: then the next one is started a
// little early and kept in a queue, which begins at the exact moment where the first one ends.
const BLOCK = 128;
const SILENCE = 1e-5;

class Queue {
    constructor(size) {
        this.channels = [new Float32Array(size), new Float32Array(size)];
        this.size = size;
        this.clear();
    }

    // A block stays behind, to see what comes next.
    clear(length = BLOCK) {
        for (const channel of this.channels) channel.fill(0);
        this.start = 0;
        this.length = length;
    }

    push(input, from = 0) {
        if (this.length + BLOCK > this.size) return false;
        for (let c = 0; c < 2; c += 1) {
            const source = input[c] ?? input[0];
            for (let i = from; i < BLOCK; i += 1) this.channels[c][(this.start + this.length + i - from) % this.size] = source ? source[i] : 0;
        }
        this.length += BLOCK - from;
        return true;
    }

    pop(output, from = 0) {
        const count = Math.min(this.length, BLOCK - from);
        for (let c = 0; c < output.length; c += 1) {
            for (let i = 0; i < count; i += 1) output[c][from + i] = this.channels[c % 2][(this.start + i) % this.size];
        }
        this.start = (this.start + count) % this.size;
        this.length -= count;
    }

    // Whether the next block is there, and silent.
    isEnding() {
        if (this.length < BLOCK) return false;
        return this.channels.every((channel) => {
            for (let i = 0; i < BLOCK; i += 1) if (Math.abs(channel[(this.start + i) % this.size]) > SILENCE) return false;
            return true;
        });
    }
}

const firstSound = (input) => {
    for (let i = 0; i < BLOCK; i += 1) if (input.some((channel) => Math.abs(channel[i]) > 0)) return i;
    return -1;
};
const endOf = (output) => {
    let end = BLOCK;
    while (end > 0 && output.every((channel) => Math.abs(channel[end - 1]) <= SILENCE)) end -= 1;
    return end;
};

class Mixer extends AudioWorkletProcessor {
    constructor() {
        super();
        this.queues = [new Queue(sampleRate * 5), new Queue(sampleRate * 5)];
        this.join = null; // { from, to, begun }
        this.port.onmessage = ({ data }) => {
            if (data.type === 'clear') this.queues[data.player].clear();
            if (data.type === 'cancel') this.join = null;
            if (data.type === 'join') {
                this.join = { id: data.id, from: data.from, to: data.to, begun: false };
                this.queues[data.to].clear(0);
            }
            // A song may really begin with silence, which belongs to it.
            if (data.type === 'begin' && this.join) this.join.begun = true;
        };
    }

    process(inputs, outputs) {
        const { join } = this;
        for (const player of [0, 1]) {
            const input = inputs[player];
            const queue = this.queues[player];
            if (join?.to !== player) {
                queue.push(input);
                queue.pop(outputs[player]);
            } else if (join.begun) {
                if (!queue.push(input)) this.finish(0, outputs);
            } else {
                const at = firstSound(input);
                join.begun = at >= 0;
                if (join.begun) queue.push(input, at);
            }
        }
        if (this.join && this.queues[join.from].isEnding()) {
            const end = endOf(outputs[join.from]);
            if (end < BLOCK || this.queues[join.to].length) this.finish(end, outputs);
        }
        return true;
    }

    finish(at, outputs) {
        const { id, to } = this.join;
        const queue = this.queues[to];
        queue.pop(outputs[to], at);
        this.join = null;
        this.port.postMessage({ id, late: queue.length / sampleRate });
    }
}

registerProcessor('mixer', Mixer);
