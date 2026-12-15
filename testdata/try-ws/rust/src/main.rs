use tryws::fib;

fn main() {
    for n in 0..10 {
        println!("fib({n}) = {}", fib(n));
    }
}
