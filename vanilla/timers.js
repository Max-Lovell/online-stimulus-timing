const timers = {
    'rAF': {
        name: 'rAF',
        // duration, show, onFrame, hide, onFinish, frameIntervalEstimate, rounding, tolerance
        run: (show, hide, duration) => new Promise(resolve => rAFLoop({show, hide, duration, onFinish: (data) => resolve(data)}))
    },
    'setTimeout': {
        name: 'setTimeout',
        run: (show, hide, duration) => new Promise(resolve => {
            const startTime = performance.now()
            show()
            function onFinish() {
                hide()
                const endTime = performance.now()
                resolve({startTime, endTime, recordedDuration: endTime-startTime})
            }
            setTimeout(onFinish, duration)
        })
    }
}
