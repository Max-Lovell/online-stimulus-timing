// @ts-check
// helpers
function lowerMiddle(array){
    return array[Math.floor((array.length-1)/2)]
}

function addIntervalSorted(interval, sortedIntervals) {
    const index = sortedIntervals.findIndex((ifi) => ifi>interval)
    index === -1 ? sortedIntervals.push(interval) : sortedIntervals.splice(index, 0, interval) // -1 on splice adds as second to last
}

// Table
const intervalStats = {
    'median': () => {
        const sortedIntervals = []

        function median(interval){
            addIntervalSorted(interval, sortedIntervals)
            return lowerMiddle(sortedIntervals)
        }

        // Pick lower of two values in an even length array median, as missed frames only extend times
        return median;
    },
    'mean': () => {
        let count = 0
        let elapsed = 0

        function mean(interval) {
            count++
            elapsed += interval
            return elapsed / count
        }

        return mean
    },
    'robustMean': () => {
        // Note this grows over time, so create fresh per trial
        const intervals = []
        let elapsed = 0
        const median = intervalStats.median()

        function robustMean(interval) {
            intervals.push(interval)
            const medianInterval = median(interval)
            // cause of growth is calculating this here
            let normalisedFrameCount = 0
            for(let i = 0; i < intervals.length; i++) {
                normalisedFrameCount += Math.round(intervals[i] / medianInterval)
            }

            elapsed += interval
            return elapsed / normalisedFrameCount
        }

        // Accounts for if an rAF callback is too long - extends over multiple frames.
        return robustMean
    }
}

const intervalDiagnostics = {
    'medianAbsoluteDeviation': () => {
        const intervals = []
        const median = intervalStats.median()

        function medianAbsoluteDeviation(interval) {
            // should be about .1 if quantisation on
            intervals.push(interval)
            const medianInterval = median(interval)
            const sortedDeviations = intervals.map(x => Math.abs(x-medianInterval)).sort((a, b) => a-b);
            return lowerMiddle(sortedDeviations);
        }

        return medianAbsoluteDeviation
    }
}

function createFrameIntervalEstimator(method = 'median', priorIntervals) {
    // Note: best create one of these per trial and recalculate
    // Note intervalStats[method] also finds inherited names, so hasOwn is required.
    if(!Object.hasOwn(intervalStats, method)) throw new TypeError(`Method ${method} not supported, must be one of: ${Object.keys(intervalStats).join(', ')}`)
    if(priorIntervals !== null && priorIntervals !== undefined && !Array.isArray(priorIntervals)) throw new TypeError(`priorIntervals must be an array`)
    const averager = intervalStats[method]()

    // Preload if provided
    if(priorIntervals !== null && priorIntervals !== undefined) {
        for(const interval of priorIntervals) {
            if(!(typeof interval === 'number' && Number.isFinite(interval) && interval > 0)) throw new TypeError(`Each element of priorIntervals must be a finite number > 0, but ${interval} is ${typeof interval}`)
            averager(interval)
        }
    }

    return averager
}
